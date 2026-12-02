# Hearing Damage interactive cover

A standalone hand- and audio-reactive cover study for Thom Yorke's 2009 single “Hearing Damage.”

## Interaction map

- Move a pointer or tracked index finger to repel nearby contour slices. Faster sweeps create a short elastic wake, and a pressure ring shows the active force area.
- Press and drag, or pinch, to compress only the lettering inside the two centered plaques.
- Press Space, double-click, or use the control for a brief full-cover line expansion. Hold an open palm to keep the white lines expanded, then close the palm to retract them.
- Bass rolls and lifts the lower white-line field, mids and highs create moving typography echoes, and detected beats punch the contours upward while flashing the supplied artwork.
- A luminance-keyed cutout of the upper-right winged lion breathes with bass, rises on detected beats, and sways with the midrange while audio is active. A texture-matched clean plate temporarily conceals the printed lion so the motion reads as true separation rather than a faint duplicate.

The supplied 1200 × 1200 cover image remains intact as the base artwork. Interactive layers reuse clipped regions of that same image so the typography, texture, and illustration remain faithful to the original. Pinch masks the original letter bands and scales matching text crops while leaving both ornamental plaque shapes untouched.

The prototype keeps its gesture and audio-analysis helpers in this directory and loads the official MediaPipe hand-landmarker model from Google’s model storage. Camera frames remain in the browser and are never displayed or uploaded.
