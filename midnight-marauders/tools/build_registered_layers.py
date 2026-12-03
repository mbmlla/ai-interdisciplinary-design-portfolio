#!/usr/bin/env python3
"""Build pixel-registered Midnight Marauders artwork layers and a still proof.

The visible artwork in each transparent layer is sampled from the original
640×640 cover. Hidden background regions use a separate reconstruction source.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
SOURCE = ASSETS / "midnight-marauders-cover.jpeg"
OUTPUT_DIR = ASSETS / "registered-layers"
RECONSTRUCTION_SOURCE = ROOT / "tools" / "reference" / "midnight-clean-reconstruction.png"
CLOCKLESS_BORDER_REFERENCE = ROOT / "tools" / "reference" / "midnight-clockless-border-reference.png"
CLOCK_TILE_SIZE = 34
CLOCK_COUNT_PER_EDGE = 19
CLOCK_PAD = 3
CLOCK_CENTER_START = 14
CLOCK_BORDER_WIDTH = 31


def save_rgba(path: Path, pixels: np.ndarray) -> None:
    Image.fromarray(pixels.astype(np.uint8), "RGBA").save(path, optimize=True)


def rgba_from_mask(source_rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    rgb = source_rgb.copy()
    rgb[alpha == 0] = 0
    return np.dstack((rgb, alpha.astype(np.uint8)))


def clock_centers() -> list[int]:
    return [CLOCK_CENTER_START + CLOCK_TILE_SIZE * index for index in range(CLOCK_COUNT_PER_EDGE)]


def build_clock_mask(size: int = 640) -> np.ndarray:
    """Mask the 72 unique clock disks around the registered cover perimeter."""
    mask = np.zeros((size, size), dtype=np.uint8)
    centers = clock_centers()
    first, last = centers[0], centers[-1]
    for coordinate in centers:
        cv2.circle(mask, (coordinate, first), 16, 255, cv2.FILLED, cv2.LINE_AA)
        cv2.circle(mask, (last, coordinate), 16, 255, cv2.FILLED, cv2.LINE_AA)
        cv2.circle(mask, (coordinate, last), 16, 255, cv2.FILLED, cv2.LINE_AA)
        cv2.circle(mask, (first, coordinate), 16, 255, cv2.FILLED, cv2.LINE_AA)
    return mask


def build_clock_frame_mask(size: int = 640) -> np.ndarray:
    mask = np.zeros((size, size), dtype=np.uint8)
    width = CLOCK_BORDER_WIDTH
    mask[:width, :] = 255
    mask[-width:, :] = 255
    mask[:, :width] = 255
    mask[:, -width:] = 255
    return mask


def clean_type_clock_fragments(source_rgb: np.ndarray, alpha: np.ndarray, frame_mask: np.ndarray) -> np.ndarray:
    """Keep printed yellow lettering over the frame, but discard baked clock faces."""
    hue, saturation, value = cv2.split(cv2.cvtColor(source_rgb, cv2.COLOR_RGB2HSV))
    strict_yellow = (
        (hue >= 20)
        & (hue <= 30)
        & (saturation >= 155)
        & (value >= 55)
        & (alpha > 0)
    ).astype(np.uint8) * 255
    count, labels, stats, _ = cv2.connectedComponentsWithStats(strict_yellow, 8)
    yellow_core = np.zeros_like(strict_yellow)
    for label in range(1, count):
        component = labels == label
        continues_inside = np.any(component & (frame_mask == 0))
        if stats[label, cv2.CC_STAT_AREA] >= 8 or continues_inside:
            yellow_core[component] = 255

    letter_envelope = cv2.dilate(
        yellow_core,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
        iterations=1,
    ) > 0
    relaxed_yellow = (
        (hue >= 15)
        & (hue <= 34)
        & (saturation >= 45)
        & (value >= 40)
    )
    dark_outline = (value <= 100) & (saturation <= 180)
    keep = (yellow_core > 0) | (letter_envelope & (relaxed_yellow | dark_outline))
    cleaned = alpha.copy()
    discard = (frame_mask > 0) & ~keep
    cleaned[discard] = 0
    return cleaned


def build_clock_sheet(source_rgb: np.ndarray) -> np.ndarray:
    """Pack four registered edge strips into transparent 34px clock tiles."""
    padded = cv2.copyMakeBorder(
        source_rgb,
        CLOCK_PAD,
        CLOCK_PAD,
        CLOCK_PAD,
        CLOCK_PAD,
        cv2.BORDER_REFLECT_101,
    )
    sheet = np.zeros(
        (CLOCK_TILE_SIZE * 4, CLOCK_TILE_SIZE * CLOCK_COUNT_PER_EDGE, 4),
        dtype=np.uint8,
    )
    yy, xx = np.indices((CLOCK_TILE_SIZE, CLOCK_TILE_SIZE), dtype=np.float32)
    distance = np.hypot(xx - CLOCK_TILE_SIZE / 2, yy - CLOCK_TILE_SIZE / 2)
    tile_alpha = np.clip((16.25 - distance) / 1.15, 0, 1) * 255
    tile_alpha = tile_alpha.astype(np.uint8)

    edge_tiles = []
    for index in range(CLOCK_COUNT_PER_EDGE):
        offset = index * CLOCK_TILE_SIZE
        edge_tiles.append(
            (
                padded[0:CLOCK_TILE_SIZE, offset : offset + CLOCK_TILE_SIZE],
                padded[offset : offset + CLOCK_TILE_SIZE, -CLOCK_TILE_SIZE:],
                padded[-CLOCK_TILE_SIZE:, offset : offset + CLOCK_TILE_SIZE],
                padded[offset : offset + CLOCK_TILE_SIZE, 0:CLOCK_TILE_SIZE],
            )
        )

    for column, tiles in enumerate(edge_tiles):
        for row, tile in enumerate(tiles):
            x0 = column * CLOCK_TILE_SIZE
            y0 = row * CLOCK_TILE_SIZE
            sheet[y0 : y0 + CLOCK_TILE_SIZE, x0 : x0 + CLOCK_TILE_SIZE, :3] = tile
            sheet[y0 : y0 + CLOCK_TILE_SIZE, x0 : x0 + CLOCK_TILE_SIZE, 3] = tile_alpha
    return sheet


def build_clockless_plate(source_rgb: np.ndarray) -> np.ndarray:
    """Replace only the 31px outer clock ring with a continuous printed border."""
    if not CLOCKLESS_BORDER_REFERENCE.exists():
        raise FileNotFoundError(
            "Missing clockless border reference: " f"{CLOCKLESS_BORDER_REFERENCE}"
        )
    border = np.asarray(
        Image.open(CLOCKLESS_BORDER_REFERENCE)
        .convert("RGB")
        .resize((640, 640), Image.Resampling.LANCZOS)
    )
    result = source_rgb.copy()
    width = CLOCK_BORDER_WIDTH
    result[:width, :] = border[:width, :]
    result[-width:, :] = border[-width:, :]
    result[:, :width] = border[:, :width]
    result[:, -width:] = border[:, -width:]
    return result


def bridge_vertical_artwork(rgb: np.ndarray, repair: np.ndarray, artwork: np.ndarray) -> np.ndarray:
    """Continue vertical print stripes through small removed lettering runs."""
    result = rgb.copy().astype(np.float32)
    _, width = repair.shape
    for x in range(width):
        ys = np.flatnonzero(repair[:, x])
        if ys.size == 0:
            continue
        starts = np.r_[0, np.flatnonzero(np.diff(ys) > 1) + 1]
        ends = np.r_[starts[1:], ys.size]
        valid = np.flatnonzero(artwork[:, x] & ~repair[:, x])
        for start, end in zip(starts, ends):
            run = ys[start:end]
            y0, y1 = int(run[0]), int(run[-1])
            above = valid[valid < y0]
            below = valid[valid > y1]
            ya = int(above[-1]) if above.size else None
            yb = int(below[0]) if below.size else None
            if ya is None and yb is None:
                continue
            if ya is None:
                result[run, x] = result[yb, x]
            elif yb is None:
                result[run, x] = result[ya, x]
            else:
                span = max(1, yb - ya)
                for y in run:
                    mix = (y - ya) / span
                    result[y, x] = result[ya, x] * (1 - mix) + result[yb, x] * mix
    return np.clip(result, 0, 255).astype(np.uint8)


def dominant_color_mask(source_rgb: np.ndarray) -> np.ndarray:
    """Return the saturated cover ink that chiefly belongs to the figure/type."""
    hsv = cv2.cvtColor(source_rgb, cv2.COLOR_RGB2HSV)
    hue, sat, val = cv2.split(hsv)
    red = ((hue <= 13) | (hue >= 172)) & (sat >= 92) & (val >= 48)
    green = (hue >= 31) & (hue <= 92) & (sat >= 70) & (val >= 38)
    yellow = (hue >= 14) & (hue <= 39) & (sat >= 78) & (val >= 75)
    return ((red | green | yellow).astype(np.uint8) * 255)


def red_green_mask(rgb: np.ndarray, alpha: np.ndarray | None = None) -> np.ndarray:
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    hue, sat, val = cv2.split(hsv)
    red = ((hue <= 12) | (hue >= 173)) & (sat >= 100) & (val >= 45)
    green = (hue >= 31) & (hue <= 91) & (sat >= 76) & (val >= 34)
    result = (red | green)
    if alpha is not None:
        result &= alpha >= 80
    return result.astype(np.uint8) * 255


def build_figure_mask(source_rgb: np.ndarray) -> np.ndarray:
    """Recover the silhouette from the figure's exclusive red/green ink."""
    ink = red_green_mask(source_rgb)
    gate = np.zeros_like(ink)
    gate[28:608, 31:609] = 255
    ink = cv2.bitwise_and(ink, gate)
    joined = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    joined = cv2.dilate(joined, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)), iterations=1)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(joined, 8)
    if count <= 1:
        raise RuntimeError("Could not isolate the central figure")
    largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    component = (labels == largest).astype(np.uint8) * 255

    contours, _ = cv2.findContours(component, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    solid = np.zeros_like(component)
    cv2.drawContours(solid, [max(contours, key=cv2.contourArea)], -1, 255, cv2.FILLED)
    solid = cv2.erode(solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)), iterations=1)
    nearby = cv2.dilate(solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)), iterations=1)
    yellow = cv2.bitwise_and(yellow_only_mask(source_rgb), gate)
    perimeter = cv2.bitwise_and(yellow, nearby)
    union = cv2.bitwise_or(solid, perimeter)
    union = cv2.morphologyEx(union, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    contours, _ = cv2.findContours(union, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    final = np.zeros_like(union)
    cv2.drawContours(final, [max(contours, key=cv2.contourArea)], -1, 255, cv2.FILLED)

    # Black portions of the legs have no color seed of their own. Trace those
    # three enclosed shapes from the visible yellow perimeter so the mask does
    # not leave dark stripes behind on the clean plate.
    left_leg = np.array(
        [[123, 538], [102, 560], [87, 580], [69, 600], [66, 607],
         [198, 607], [207, 600], [235, 580], [263, 560], [298, 538]],
        dtype=np.int32,
    )
    right_leg = np.array(
        [[342, 538], [379, 560], [406, 580], [434, 600], [443, 607],
         [575, 607], [568, 600], [551, 580], [533, 560], [513, 538]],
        dtype=np.int32,
    )
    center_leg = np.array(
        [[296, 533], [352, 533], [331, 592], [322, 568], [312, 592]],
        dtype=np.int32,
    )
    cv2.fillPoly(final, [left_leg, right_leg, center_leg], 255)

    # Tighten the torso to the actual yellow perimeter, removing the few pixels
    # of portrait fringe introduced while joining the separated color stripes.
    torso_left = np.full(348, np.nan, dtype=np.float32)
    torso_right = np.full(348, np.nan, dtype=np.float32)
    for row, y in enumerate(range(145, 493)):
        if 270 <= y < 356:
            continue
        xs = np.flatnonzero(yellow[y, 185:456]) + 185
        if xs.size >= 4:
            torso_left[row] = xs.min()
            torso_right[row] = xs.max()
    known = np.flatnonzero(~np.isnan(torso_left) & ~np.isnan(torso_right))
    rows = np.arange(torso_left.size)
    torso_left = np.interp(rows, known, torso_left[known])
    torso_right = np.interp(rows, known, torso_right[known])
    torso_left = cv2.medianBlur(torso_left.astype(np.float32).reshape(-1, 1), 5).ravel()
    torso_right = cv2.medianBlur(torso_right.astype(np.float32).reshape(-1, 1), 5).ravel()
    final[145:493, 175:466] = 0
    for row, y in enumerate(range(145, 493)):
        lo = max(175, int(torso_left[row]) - 2)
        hi = min(465, int(torso_right[row]) + 2)
        final[y, lo : hi + 1] = 255
    # The title obscures the crown, so restore the known head silhouette beneath
    # it before the type is separated. Visible boundary pixels still come from
    # the source-derived contour.
    head = np.array(
        [[289, 35], [350, 38], [366, 62], [366, 126], [354, 150], [339, 158],
         [303, 158], [286, 146], [276, 124], [278, 64]],
        dtype=np.int32,
    )
    cv2.fillPoly(final, [head], 255)
    final = cv2.morphologyEx(final, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    # Claim the narrow black keyline immediately outside the color silhouette.
    value = cv2.cvtColor(source_rgb, cv2.COLOR_RGB2HSV)[:, :, 2]
    outer = cv2.dilate(final, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)), iterations=1)
    dark_keyline = (outer > 0) & (final == 0) & (value <= 76)
    final[dark_keyline] = 255
    nearby_color = cv2.dilate(final, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)), iterations=1)
    source_color = dominant_color_mask(source_rgb)
    final[(nearby_color > 0) & (source_color > 0)] = 255
    final[:30] = 0
    final[608:] = 0
    final[:, :32] = 0
    final[:, 608:] = 0
    edge = cv2.GaussianBlur(final, (0, 0), 0.55)
    edge[609:] = 0
    return np.where(final == 255, 255, edge).astype(np.uint8)


def yellow_only_mask(rgb: np.ndarray, alpha: np.ndarray | None = None) -> np.ndarray:
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    hue, sat, val = cv2.split(hsv)
    result = (hue >= 13) & (hue <= 39) & (sat >= 62) & (val >= 72)
    if alpha is not None:
        result &= alpha >= 18
    return result.astype(np.uint8) * 255


def connected_yellow_type_mask(
    source_rgb: np.ndarray,
    region: tuple[int, int, int, int],
    figure_alpha: np.ndarray,
) -> np.ndarray:
    """Extract ochre handwriting in a bounded region using source pixels."""
    x0, y0, x1, y1 = region
    hsv = cv2.cvtColor(source_rgb, cv2.COLOR_RGB2HSV)
    hue, sat, val = cv2.split(hsv)
    yellow = ((hue >= 13) & (hue <= 39) & (sat >= 62) & (val >= 72)).astype(np.uint8) * 255
    roi_gate = np.zeros_like(yellow)
    roi_gate[y0:y1, x0:x1] = 255
    yellow = cv2.bitwise_and(yellow, roi_gate)
    # Remove yellow ink along the silhouette edge; this is the figure's printed
    # outline, not handwriting. Lettering over the interior remains eligible.
    inner = cv2.erode((figure_alpha >= 64).astype(np.uint8) * 255, np.ones((9, 9), np.uint8), iterations=1)
    edge_band = ((figure_alpha >= 12) & (inner == 0))
    yellow[edge_band] = 0
    yellow = cv2.morphologyEx(yellow, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8), iterations=1)

    count, labels, stats, _ = cv2.connectedComponentsWithStats(yellow, 8)
    kept = np.zeros_like(yellow)
    for label in range(1, count):
        x, y, w, h, area = stats[label]
        # Hand-drawn letters have meaningful area and height; this rejects
        # portrait highlights and isolated yellow compression artifacts.
        if area >= 8 and h >= 5 and w >= 2:
            kept[labels == label] = 255

    # Recover the dark printed outline and softly compressed JPEG edge pixels
    # immediately around the ochre core. The narrow color/value gate prevents
    # adjacent portrait texture from becoming part of the typography cutout.
    halo = cv2.dilate(kept, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)), iterations=1)
    relaxed = ((hue >= 11) & (hue <= 43) & (sat >= 34) & (val >= 55)).astype(np.uint8) * 255
    dark_outline = ((val <= 118) & (sat <= 150)).astype(np.uint8) * 255
    edge_ink = cv2.bitwise_or(relaxed, dark_outline)
    alpha = cv2.bitwise_and(halo, edge_ink)
    alpha = np.maximum(alpha, kept)
    alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8), iterations=1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.5)
    alpha[kept > 0] = 255
    alpha[:, :20] = 0
    alpha[:, 621:] = 0
    return alpha


def clone_reconstruction(
    source_rgb: np.ndarray,
    figure_alpha: np.ndarray,
    type_alpha: np.ndarray,
) -> np.ndarray:
    """Reconstruct only the artwork footprint, preserving the rest exactly."""
    if RECONSTRUCTION_SOURCE.exists():
        reconstruction = np.asarray(
            Image.open(RECONSTRUCTION_SOURCE).convert("RGB").resize((640, 640), Image.Resampling.LANCZOS)
        )
    else:
        reconstruction = source_rgb.copy()
        rows = [(44, 137), (137, 230), (230, 324), (324, 418), (418, 512), (512, 607)]
        for row_index, (top, bottom) in enumerate(rows):
            src_x = 35 if row_index % 2 == 0 else 438
            strip = source_rgb[top:bottom, src_x : src_x + 167]
            reconstruction[top:bottom, 140:500] = np.tile(strip, (1, 4, 1))[:, :360]

    # The synthesized portrait grid is used only where the figure had hidden
    # the real cover. A tight feather avoids a seam while keeping all unrelated
    # source pixels unchanged.
    body_blend = cv2.GaussianBlur(figure_alpha, (0, 0), 0.8).astype(np.float32) / 255.0
    body_blend = body_blend[:, :, None]
    plate = np.clip(source_rgb * (1 - body_blend) + reconstruction * body_blend, 0, 255).astype(np.uint8)

    # Outside the body, use the same reconstructed portrait grid beneath the
    # lettering. This avoids the radial smearing produced by large inpainted
    # letter groups while keeping the replacement tightly masked.
    type_only = ((type_alpha >= 16) & (figure_alpha < 16)).astype(np.uint8) * 255
    type_only = cv2.dilate(type_only, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)), iterations=1)
    type_blend = cv2.GaussianBlur(type_only, (0, 0), 0.6).astype(np.float32) / 255.0
    type_blend = type_blend[:, :, None]
    return np.clip(plate * (1 - type_blend) + reconstruction * type_blend, 0, 255).astype(np.uint8)


def checkerboard(size: tuple[int, int], cell: int = 16) -> Image.Image:
    w, h = size
    y, x = np.indices((h, w))
    board = ((x // cell + y // cell) % 2) * 24 + 220
    rgb = np.dstack((board, board, board)).astype(np.uint8)
    return Image.fromarray(rgb, "RGB")


def fit_panel(image: Image.Image, size: int = 430, checker: bool = False) -> Image.Image:
    base = checkerboard((size, size)) if checker else Image.new("RGB", (size, size), "#ece9e2")
    fitted = image.copy()
    fitted.thumbnail((size, size), Image.Resampling.LANCZOS)
    x = (size - fitted.width) // 2
    y = (size - fitted.height) // 2
    if fitted.mode == "RGBA":
        base.paste(fitted, (x, y), fitted)
    else:
        base.paste(fitted.convert("RGB"), (x, y))
    return base


def make_proof(images: list[tuple[str, Image.Image, bool]], path: Path) -> None:
    panel = 430
    gap = 28
    title_h = 52
    width = panel * 3 + gap * 4
    height = (panel + title_h) * 2 + gap * 3
    proof = Image.new("RGB", (width, height), "#11110f")
    draw = ImageDraw.Draw(proof)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 22)
    except OSError:
        font = ImageFont.load_default()

    for index, (label, image, transparent) in enumerate(images):
        col, row = index % 3, index // 3
        x = gap + col * (panel + gap)
        y = gap + row * (panel + title_h + gap)
        proof.paste(fit_panel(image, panel, transparent), (x, y))
        draw.text((x, y + panel + 14), label.upper(), font=font, fill="#f2eee6")
    proof.save(path, optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    source = np.asarray(Image.open(SOURCE).convert("RGB"))
    figure_alpha = build_figure_mask(source)
    top_alpha = connected_yellow_type_mask(source, (16, 4, 625, 104), figure_alpha)
    bottom_alpha = connected_yellow_type_mask(source, (18, 269, 623, 360), figure_alpha)
    clock_mask = build_clock_mask()
    frame_mask = build_clock_frame_mask()
    top_alpha = clean_type_clock_fragments(source, top_alpha, frame_mask)
    bottom_alpha = clean_type_clock_fragments(source, bottom_alpha, frame_mask)
    figure_alpha[frame_mask > 0] = 0

    # Visible body pixels remain the original cover. Only the tiny portions
    # hidden beneath yellow letters use the registered title-free reference,
    # preventing a ghost title when the type later moves independently.
    body_rgb = source.copy()
    type_union = np.maximum(top_alpha, bottom_alpha)
    hidden_type = (type_union >= 12) & (figure_alpha >= 12)
    body_rgb = bridge_vertical_artwork(body_rgb, hidden_type, figure_alpha >= 12)
    body = rgba_from_mask(body_rgb, figure_alpha)
    top_type = rgba_from_mask(source, top_alpha)
    bottom_type = rgba_from_mask(source, bottom_alpha)
    removal = np.maximum(figure_alpha, type_union)
    registered_background = clone_reconstruction(source, figure_alpha, type_union)
    clock_sheet = build_clock_sheet(registered_background)
    clock_layer = rgba_from_mask(registered_background, clock_mask)
    clean_rgb = build_clockless_plate(registered_background)
    clean = np.dstack((clean_rgb, np.full((640, 640), 255, dtype=np.uint8)))

    save_rgba(OUTPUT_DIR / "midnight-striped-body.png", body)
    save_rgba(OUTPUT_DIR / "midnight-type-top.png", top_type)
    save_rgba(OUTPUT_DIR / "midnight-type-bottom.png", bottom_type)
    save_rgba(OUTPUT_DIR / "midnight-clean-plate.png", clean)
    save_rgba(OUTPUT_DIR / "midnight-clock-sheet.png", clock_sheet)

    reassembled = Image.fromarray(clean, "RGBA")
    for layer in [
        Image.fromarray(body, "RGBA"),
        Image.fromarray(clock_layer, "RGBA"),
        Image.fromarray(top_type, "RGBA"),
        Image.fromarray(bottom_type, "RGBA"),
    ]:
        reassembled.alpha_composite(layer)
    reassembled.save(OUTPUT_DIR / "midnight-reassembled-proof.png", optimize=True)

    type_combined = np.zeros_like(body)
    type_combined[:, :, :3] = source
    type_combined[:, :, 3] = np.maximum(top_alpha, bottom_alpha)
    make_proof(
        [
            ("Original cover", Image.fromarray(source, "RGB"), False),
            ("Clockless background plate", Image.fromarray(clean, "RGBA"), False),
            ("Clock sprite sheet", Image.fromarray(clock_sheet, "RGBA"), True),
            ("Figure — source pixels", Image.fromarray(body, "RGBA"), True),
            ("Yellow lettering — source pixels", Image.fromarray(type_combined, "RGBA"), True),
            ("Reassembled still", reassembled, False),
        ],
        OUTPUT_DIR / "midnight-layer-proof.png",
    )

    if args.debug:
        debug = np.dstack((removal, removal, removal, np.full_like(removal, 255)))
        save_rgba(OUTPUT_DIR / "debug-removal-mask.png", debug)
    print(f"wrote layers to {OUTPUT_DIR}")


if __name__ == "__main__":
    main()
