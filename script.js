const previewCanvas = document.querySelector("#flow-canvas");
const titleCard = document.querySelector("[data-title-card]");

if (titleCard) {
  const titleToggle = titleCard.querySelector("[data-title-toggle]");
  const titleStatus = titleCard.querySelector("[data-title-status]");
  let moving = false;

  titleToggle.addEventListener("click", () => {
    moving = !moving;
    titleCard.classList.toggle("is-title-moving", moving);
    titleToggle.setAttribute("aria-pressed", String(moving));
    titleToggle.setAttribute(
      "aria-label",
      moving ? "Pause the title movement" : "Start the title movement",
    );
    titleStatus.textContent = moving
      ? "The two title lines are moving in opposite directions."
      : "The title movement is paused.";
  });
}

const projectCarousel = document.querySelector("[data-project-carousel]");

if (projectCarousel) {
  const projectTrack = projectCarousel.querySelector("[data-project-track]");
  const projectCards = Array.from(projectTrack.querySelectorAll(".preview-project"));
  const previousButton = projectCarousel.querySelector("[data-project-previous]");
  const nextButton = projectCarousel.querySelector("[data-project-next]");
  const projectStatus = projectCarousel.querySelector("[data-project-status]");
  const phoneLayout = window.matchMedia("(max-width: 31rem)");
  let projectIndex = 0;

  function visibleProjectCount() {
    return phoneLayout.matches ? 1 : 2;
  }

  function updateProjectCarousel() {
    const visibleCount = Math.min(visibleProjectCount(), projectCards.length);
    const maximumIndex = Math.max(0, projectCards.length - visibleCount);
    projectIndex = Math.max(0, Math.min(maximumIndex, projectIndex));

    const cardWidth = projectCards[0]?.getBoundingClientRect().width || 0;
    const gap = Number.parseFloat(getComputedStyle(projectTrack).gap) || 0;
    projectTrack.style.transform = `translateX(${-projectIndex * (cardWidth + gap)}px)`;

    previousButton.disabled = projectIndex === 0;
    nextButton.disabled = projectIndex === maximumIndex;
    projectStatus.textContent = `Projects ${projectIndex + 1}–${Math.min(
      projectIndex + visibleCount,
      projectCards.length,
    )} of ${projectCards.length}`;
  }

  previousButton.addEventListener("click", () => {
    projectIndex -= 1;
    updateProjectCarousel();
  });

  nextButton.addEventListener("click", () => {
    projectIndex += 1;
    updateProjectCarousel();
  });

  phoneLayout.addEventListener("change", updateProjectCarousel);
  new ResizeObserver(updateProjectCarousel).observe(projectCarousel);
  updateProjectCarousel();
}

if (previewCanvas) {
  const previewContext = previewCanvas.getContext("2d", { alpha: false });
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const blobs = [
    createBlob(0.15, 0.24, 0.16, "#0000ff", 0.4, 0.54, 0.018, 0.026),
    createBlob(0.4, 0.7, 0.19, "#0000ff", 1.7, 0.46, -0.014, -0.022),
    createBlob(0.76, 0.24, 0.14, "#f4f1ea", 2.8, 0.5, -0.012, 0.024),
    createBlob(0.82, 0.74, 0.2, "#0000ff", 4.1, 0.4, 0.011, -0.025),
    createBlob(0.34, 0.34, 0.11, "#f4f1ea", 5.2, 0.58, 0.014, -0.018),
    createBlob(0.61, 0.5, 0.13, "#0000ff", 6.4, 0.48, -0.012, 0.021),
  ];
  const pointer = {
    x: 0.5,
    y: 0.5,
    active: false,
    blob: null,
    offsetX: 0,
    offsetY: 0,
    downX: 0,
    downY: 0,
    dragged: false,
    lastTime: performance.now(),
  };

  let width = 0;
  let height = 0;
  let frame = 0;
  let start = performance.now();
  let previous = start;
  let currentTime = 0;

  function createBlob(x, y, baseRadius, color, phase, speed, vx, vy) {
    return {
      x,
      y,
      baseRadius,
      color,
      glow:
        color === "#0000ff"
          ? "rgba(0, 0, 255, 0.76)"
          : "rgba(244, 241, 234, 0.68)",
      vx,
      vy,
      phase,
      speed,
      sizeSpeed: speed * 0.72 + 0.18,
      pulse: 0,
      dragging: false,
      parts: 1,
    };
  }

  function blobRadius(blob, time = currentTime) {
    const breathing = Math.sin(time * blob.sizeSpeed + blob.phase) * 0.12;
    const secondary = Math.sin(time * blob.speed * 0.43 - blob.phase) * 0.045;
    const verticalChange = Math.sin((blob.y - 0.5) * Math.PI) * 0.035;
    const pulse = blob.pulse * 0.16;
    return Math.max(
      26,
      Math.min(width, height) *
        blob.baseRadius *
        (1 + breathing + secondary + verticalChange + pulse),
    );
  }

  function syncBlobMetadata(action = "ready") {
    previewCanvas.dataset.blobCount = String(blobs.length);
    previewCanvas.dataset.lastAction = action;
  }

  function resize() {
    const bounds = previewCanvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = bounds.width;
    height = bounds.height;
    previewCanvas.width = Math.round(width * ratio);
    previewCanvas.height = Math.round(height * ratio);
    previewContext.setTransform(ratio, 0, 0, ratio, 0, 0);

    if (reducedMotion.matches) draw(performance.now());
  }

  function clampBlob(blob, x, y) {
    const radius = blobRadius(blob);
    const insetX = Math.min(0.2, (radius * 0.56) / width);
    const insetY = Math.min(0.22, (radius * 0.56) / height);

    return {
      x: Math.max(insetX, Math.min(1 - insetX, x)),
      y: Math.max(insetY, Math.min(1 - insetY, y)),
    };
  }

  function updateBlob(blob, time, delta) {
    blob.pulse *= Math.pow(0.08, delta);
    if (blob.dragging) return;

    if (!reducedMotion.matches) {
      const horizontalDrift = Math.sin(time * blob.speed + blob.phase);
      const verticalDrift = Math.cos(time * blob.speed * 0.58 + blob.phase);
      blob.vx += horizontalDrift * delta * 0.0016;
      blob.vy += verticalDrift * delta * 0.0048;

      if (pointer.active) {
        const dx = pointer.x - blob.x;
        const dy = pointer.y - blob.y;
        const distance = Math.hypot(dx, dy);
        const influence = Math.max(0, 1 - distance / 0.32);
        blob.vx += dx * influence * delta * 0.035;
        blob.vy += dy * influence * delta * 0.035;
      }

      blob.x += blob.vx * delta;
      blob.y += blob.vy * delta;
      blob.vx *= Math.pow(0.82, delta);
      blob.vy *= Math.pow(0.88, delta);
    }

    const clamped = clampBlob(blob, blob.x, blob.y);
    if (clamped.x !== blob.x) blob.vx *= -0.72;
    if (clamped.y !== blob.y) blob.vy *= -0.76;
    blob.x = clamped.x;
    blob.y = clamped.y;
  }

  function drawBlob(blob, index, time) {
    const centerX = blob.x * width;
    const centerY = blob.y * height;
    const radius = blobRadius(blob, time);
    const points = [];
    const pointCount = 44;
    const speedStretch = Math.min(0.2, Math.abs(blob.vy) * 2.4);
    const stretchX = 1 + Math.min(0.13, Math.abs(blob.vx) * 1.8) - speedStretch * 0.28;
    const stretchY = 1 + speedStretch;

    for (let point = 0; point < pointCount; point += 1) {
      const angle = (point / pointCount) * Math.PI * 2;
      const wobble =
        1 +
        Math.sin(angle * 3 + time * blob.speed + blob.phase) * 0.082 +
        Math.sin(angle * 5 - time * blob.speed * 0.72 + index) * 0.042;
      points.push({
        x: centerX + Math.cos(angle) * radius * wobble * stretchX,
        y: centerY + Math.sin(angle) * radius * wobble * stretchY,
      });
    }

    const first = points[0];
    const last = points[points.length - 1];
    previewContext.beginPath();
    previewContext.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);

    points.forEach((point, pointIndex) => {
      const next = points[(pointIndex + 1) % points.length];
      previewContext.quadraticCurveTo(
        point.x,
        point.y,
        (point.x + next.x) / 2,
        (point.y + next.y) / 2,
      );
    });

    previewContext.closePath();
    previewContext.globalAlpha = blob.dragging ? 1 : 0.9;
    previewContext.shadowBlur = radius * (blob.dragging ? 0.42 : 0.3);
    previewContext.shadowColor = blob.glow;
    previewContext.fillStyle = blob.color;
    previewContext.fill();

    previewContext.shadowBlur = 0;
    previewContext.globalAlpha = blob.color === "#0000ff" ? 0.13 : 0.18;
    previewContext.fillStyle = "#ffffff";
    previewContext.beginPath();
    previewContext.ellipse(
      centerX - radius * 0.22,
      centerY - radius * 0.24,
      radius * 0.3,
      radius * 0.2,
      -0.45,
      0,
      Math.PI * 2,
    );
    previewContext.fill();
    previewContext.globalAlpha = 1;
  }

  function draw(timestamp) {
    currentTime = reducedMotion.matches ? 0 : (timestamp - start) / 1000;
    const delta = reducedMotion.matches
      ? 0
      : Math.min(0.04, Math.max(0, (timestamp - previous) / 1000));
    previous = timestamp;

    blobs.forEach((blob) => updateBlob(blob, currentTime, delta));

    previewContext.globalCompositeOperation = "source-over";
    previewContext.globalAlpha = 1;
    previewContext.shadowBlur = 0;
    previewContext.fillStyle = "#050505";
    previewContext.fillRect(0, 0, width, height);
    blobs.forEach((blob, index) => drawBlob(blob, index, currentTime));

    if (!reducedMotion.matches) frame = requestAnimationFrame(draw);
  }

  function pointerPosition(event) {
    const bounds = previewCanvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  }

  function hitBlob(position) {
    let hit = null;
    let nearestDistance = Number.POSITIVE_INFINITY;

    blobs.forEach((blob) => {
      const distance = Math.hypot(
        (position.x - blob.x) * width,
        (position.y - blob.y) * height,
      );
      if (distance <= blobRadius(blob) * 1.08 && distance < nearestDistance) {
        hit = blob;
        nearestDistance = distance;
      }
    });

    return hit;
  }

  function splitBlob(blob) {
    if (blobs.length >= 14 || blob.baseRadius < 0.074) {
      blob.pulse = 1;
      syncBlobMetadata("pulse");
      return;
    }

    const childRadius = blob.baseRadius / Math.sqrt(2);
    const angle = blob.phase + currentTime * 0.4;
    const offsetX = (Math.cos(angle) * childRadius * height) / width;
    const offsetY = Math.sin(angle) * childRadius;
    const originalX = blob.x;
    const originalY = blob.y;
    const originalParts = blob.parts;

    blob.baseRadius = childRadius;
    blob.parts = Math.max(1, originalParts / 2);
    blob.x = originalX - offsetX * 0.52;
    blob.y = originalY - offsetY * 0.52;
    blob.vx = -Math.cos(angle) * 0.045;
    blob.vy = -Math.sin(angle) * 0.045;
    blob.pulse = 0.7;

    const child = createBlob(
      originalX + offsetX * 0.52,
      originalY + offsetY * 0.52,
      childRadius,
      blob.color,
      blob.phase + Math.PI,
      Math.max(0.34, blob.speed * 1.06),
      Math.cos(angle) * 0.045,
      Math.sin(angle) * 0.045,
    );
    child.parts = Math.max(1, originalParts / 2);
    child.pulse = 0.7;
    blobs.push(child);
    syncBlobMetadata("split");
  }

  function mergeTargetFor(blob) {
    const sourceRadius = blobRadius(blob);
    let target = null;
    let nearestDistance = Number.POSITIVE_INFINITY;

    blobs.forEach((candidate) => {
      if (candidate === blob || candidate.color !== blob.color) return;
      const distance = Math.hypot(
        (candidate.x - blob.x) * width,
        (candidate.y - blob.y) * height,
      );
      const combinedRadius = sourceRadius + blobRadius(candidate);
      if (distance < combinedRadius * 1.02 && distance < nearestDistance) {
        target = candidate;
        nearestDistance = distance;
      }
    });

    return target;
  }

  function mergeBlobs(source, target) {
    const sourceArea = source.baseRadius ** 2;
    const targetArea = target.baseRadius ** 2;
    const totalArea = sourceArea + targetArea;
    source.x = (source.x * sourceArea + target.x * targetArea) / totalArea;
    source.y = (source.y * sourceArea + target.y * targetArea) / totalArea;
    source.vx = (source.vx * sourceArea + target.vx * targetArea) / totalArea;
    source.vy = (source.vy * sourceArea + target.vy * targetArea) / totalArea;
    source.baseRadius = Math.min(0.3, Math.sqrt(totalArea));
    source.parts += target.parts;
    source.phase = (source.phase + target.phase) / 2;
    source.pulse = 1;
    blobs.splice(blobs.indexOf(target), 1);
    syncBlobMetadata("merge");
  }

  function updatePointer(event) {
    const position = pointerPosition(event);
    pointer.x = position.x;
    pointer.y = position.y;
    pointer.active = true;

    if (pointer.blob) {
      const distanceFromStart = Math.hypot(
        (position.x - pointer.downX) * width,
        (position.y - pointer.downY) * height,
      );

      if (!pointer.dragged && distanceFromStart > 8) {
        pointer.dragged = true;
        previewCanvas.classList.add("is-dragging");
      }

      if (pointer.dragged) {
        const now = performance.now();
        const elapsed = Math.max(16, now - pointer.lastTime) / 1000;
        const nextPosition = clampBlob(
          pointer.blob,
          position.x - pointer.offsetX,
          position.y - pointer.offsetY,
        );
        pointer.blob.vx = Math.max(
          -0.42,
          Math.min(0.42, (nextPosition.x - pointer.blob.x) / elapsed),
        );
        pointer.blob.vy = Math.max(
          -0.42,
          Math.min(0.42, (nextPosition.y - pointer.blob.y) / elapsed),
        );
        pointer.blob.x = nextPosition.x;
        pointer.blob.y = nextPosition.y;
        pointer.lastTime = now;
      }
    }

    if (reducedMotion.matches) draw(performance.now());
  }

  function releaseBlob(event) {
    if (!pointer.blob) return;
    const releasedBlob = pointer.blob;
    const wasDragged = pointer.dragged;
    releasedBlob.dragging = false;
    pointer.blob = null;
    pointer.dragged = false;
    previewCanvas.classList.remove("is-dragging");

    if (wasDragged) {
      const target = mergeTargetFor(releasedBlob);
      if (target) {
        mergeBlobs(releasedBlob, target);
      } else {
        syncBlobMetadata("move");
      }
    } else {
      splitBlob(releasedBlob);
    }

    if (previewCanvas.hasPointerCapture(event.pointerId)) {
      previewCanvas.releasePointerCapture(event.pointerId);
    }
    if (reducedMotion.matches) draw(performance.now());
  }

  previewCanvas.addEventListener("pointerenter", () => {
    pointer.active = true;
  });

  previewCanvas.addEventListener("pointermove", updatePointer);

  previewCanvas.addEventListener("pointerdown", (event) => {
    const position = pointerPosition(event);
    const blob = hitBlob(position);
    pointer.x = position.x;
    pointer.y = position.y;
    pointer.active = true;
    if (!blob) return;

    pointer.blob = blob;
    pointer.offsetX = position.x - blob.x;
    pointer.offsetY = position.y - blob.y;
    pointer.downX = position.x;
    pointer.downY = position.y;
    pointer.dragged = false;
    pointer.lastTime = performance.now();
    blob.dragging = true;
    blob.vx = 0;
    blob.vy = 0;
    previewCanvas.setPointerCapture(event.pointerId);
    if (reducedMotion.matches) draw(performance.now());
  });

  previewCanvas.addEventListener("pointerup", releaseBlob);
  previewCanvas.addEventListener("pointercancel", releaseBlob);
  previewCanvas.addEventListener("pointerleave", () => {
    if (!pointer.blob) pointer.active = false;
  });

  reducedMotion.addEventListener("change", () => {
    cancelAnimationFrame(frame);
    start = performance.now();
    previous = start;
    draw(start);
  });

  new ResizeObserver(resize).observe(previewCanvas);
  syncBlobMetadata();
  resize();
  draw(start);
}
