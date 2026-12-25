# Calibrate a fixed camera

Use **Capture → Calibrate mat** when the camera sees a flat rectangular station at an angle. Kinetic uses the four corners to reconstruct a top-down view before object detection. The browser keeps the frame local.

## Set up the mat

Mark four corners on a flat, matte work surface in a 16∶9 rectangle. A 64 × 36 cm area works for a small test bench. The table below gives nominal locations for that size. Measure to each **center** from the top-left corner, with x increasing rightward and y downward. The two blocks can each be about 6 cm square. Use tape outlines or flat landing pads with contrasting colors.

| Zone | Center x | Center y | Width | Height |
|---|---:|---:|---:|---:|
| Red home | 13.1 cm | 10.3 cm | 7.8 cm | 7.2 cm |
| Green home | 13.1 cm | 26.0 cm | 7.8 cm | 7.2 cm |
| Blue destination | 49.3 cm | 9.9 cm | 17.0 cm | 12.8 cm |
| Gold destination | 49.3 cm | 26.6 cm | 17.0 cm | 12.8 cm |

Scale all measurements together for a larger mat. Keep the entire rectangle visible within the centered 16∶9 crop. Avoid fingers on the markers, glossy surfaces, other red and green objects, and strong fisheye distortion.

1. Choose a camera or a local video. Place both blocks at home if possible.
2. Select **Calibrate mat** to freeze a reference frame. Mark top left, top right, bottom right, bottom left. The line should trace the perimeter without crossing.
3. Drag a marker to adjust it. For keyboard input, focus the frame and press Enter four times to place initial corners. Select any marker below the frame and nudge it with the arrow keys. Shift changes the step to eight pixels.
4. Check the overhead preview. Each block should sit inside its own outline. Both destination outlines should match the physical pads. “Blocks at home” is a one-frame check using the same color and overlap rules as capture. When the mat is empty the preview may show zero. Capture still needs a stable start.
5. Choose **Apply calibration**. Watch the corrected view while checking a known clean transfer and a deliberate wrong-block move. If either test fails, stop and correct the setup. **Use full frame** removes the correction. **Cancel** preserves the prior calibration.
6. Recalibrate after any camera movement, change in zoom, crop or mat displacement. A new source starts uncalibrated.

## What is measured

Kinetic fits a planar homography between normalized mat and camera coordinates. The exported calibration contains a version and the four source corners. Each coordinate ranges from 0 through 1 on the edges of the 16∶9 camera crop. The angle and coverage checks assume the station’s 640 × 360 working resolution.

For each output pixel center the transform locates a source position. Bilinear interpolation uses four neighboring pixels. A cached lookup table stores the source indices and weights. The detector reads the corrected frame and stored JPEGs use the same coordinate system. Do not apply the calibration again to those JPEGs.

**Coverage** is the quadrilateral area as a fraction of the camera crop. **Area scale range** is the ratio between the largest and smallest local area magnification across the mat. A value near 1 means little variation. Neither statistic measures physical accuracy.

The geometry guard rejects non-finite or out-of-frame points, reversed winding, folded outlines, sides smaller than 120 horizontal or 72 vertical working pixels in length, a corner sine below 0.3, coverage under 20%, local area density below 0.055, or a projective denominator ratio above 2.7. These are conservative engineering thresholds. If the view is rejected, move the camera closer to overhead and ensure the station fills the crop.

## Reproduce the tests

Run `npx tsx --test tests/calibration.test.ts` after installing dependencies. Six tests cover an independent analytic projective map and inverse on 441 grid points, an identity frame, subpixel interpolation and cache invalidation, invalid inputs, and two synthetic oblique-view clips.

Each clip contains 32 rendered frames at 320 × 180. The test projects block vertices using an independent camera equation before rasterization. The uncorrected clips both go to review. With calibration the clean sequence is eligible for review and the detour is held for moving the wrong block. The observed maximum center errors in this run were 0.359 px and 0.369 px respectively. The regression tolerance is 1.3 px. These controlled examples do not establish accuracy on actual cameras.

**Limits.** Four points exactly constrain a planar map. A misplaced but geometrically plausible corner can still pass. The app does not automatically detect drift, infer depth or correct lens distortion. A raised object can show parallax. The preview cannot guarantee alignment throughout a transfer. Audit the original footage separately when its preservation is required.
