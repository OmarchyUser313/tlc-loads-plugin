// Shared board-map zoom contract (Qt 6 QML + Node regression).
// All functions are pure and return null/1.0 on invalid input.

function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value)
}

function clamp(value, lo, hi) {
    if (!finiteNumber(value) || !finiteNumber(lo) || !finiteNumber(hi) || hi < lo) return null
    return Math.min(hi, Math.max(lo, value))
}

function clampZoom(value, minZoom, maxZoom) {
    return clamp(value, minZoom, maxZoom)
}

function identityZoom() {
    return { zoom: 1.0, panX: 0.0, panY: 0.0 }
}

function validGeometry(viewportW, viewportH, mapW, mapH, baseScale) {
    return finiteNumber(viewportW) && finiteNumber(viewportH)
        && finiteNumber(mapW) && finiteNumber(mapH)
        && finiteNumber(baseScale)
        && viewportW > 0 && viewportH > 0 && mapW > 0 && mapH > 0
        && baseScale > 0
}

function wheelFactor(angleDeltaY, pixelDeltaY) {
    const angle = finiteNumber(angleDeltaY) ? angleDeltaY : 0
    const pixel = finiteNumber(pixelDeltaY) ? pixelDeltaY : 0
    let delta = angle !== 0 ? angle : pixel * 8.0
    if (!finiteNumber(delta) || delta === 0) return 1.0
    const steps = clamp(delta / 120.0, -4.0, 4.0)
    if (steps === null) return 1.0
    return Math.pow(1.2, steps)
}

function baseScaleFor(viewportW, viewportH, mapW, mapH) {
    if (!finiteNumber(viewportW) || !finiteNumber(viewportH)
        || !finiteNumber(mapW) || !finiteNumber(mapH)
        || viewportW <= 0 || viewportH <= 0 || mapW <= 0 || mapH <= 0) return 0
    const scale = Math.min(viewportW / mapW, viewportH / mapH)
    return finiteNumber(scale) && scale > 0 ? scale : 0
}

// Pan bounds keep the scaled map covering the viewport as far as possible.
function clampPan(panX, panY, viewportW, viewportH, baseScale, mapW, mapH, zoom) {
    if (!finiteNumber(panX) || !finiteNumber(panY)
        || !validGeometry(viewportW, viewportH, mapW, mapH, baseScale)
        || !finiteNumber(zoom) || zoom < 1.0) return { x: 0, y: 0 }
    const scale = baseScale * zoom
    if (!finiteNumber(scale) || scale <= 0) return { x: 0, y: 0 }
    const maxX = Math.max(0, (mapW * scale - viewportW) / 2)
    const maxY = Math.max(0, (mapH * scale - viewportH) / 2)
    if (!finiteNumber(maxX) || !finiteNumber(maxY)) return { x: 0, y: 0 }
    return {
        x: Math.min(maxX, Math.max(-maxX, panX)),
        y: Math.min(maxY, Math.max(-maxY, panY))
    }
}

// Cursor-anchored zoom. Returns the pan needed for targetZoom so the projected
// map coordinate under (viewX, viewY) stays fixed, then clamps to map bounds.
function anchorPan(viewX, viewY, viewportW, viewportH, baseScale, mapW, mapH,
                   targetZoom, currentZoom, currentPanX, currentPanY) {
    if (!finiteNumber(viewX) || !finiteNumber(viewY)
        || !finiteNumber(viewportW) || !finiteNumber(viewportH)
        || !finiteNumber(baseScale) || !finiteNumber(mapW) || !finiteNumber(mapH)
        || !finiteNumber(targetZoom) || !finiteNumber(currentZoom)
        || !finiteNumber(currentPanX) || !finiteNumber(currentPanY)
        || !validGeometry(viewportW, viewportH, mapW, mapH, baseScale)
        || targetZoom < 1.0 || currentZoom < 1.0) return { x: 0, y: 0 }
    const oldScale = baseScale * currentZoom
    const oldDx = (viewportW - mapW * oldScale) / 2 + currentPanX
    const oldDy = (viewportH - mapH * oldScale) / 2 + currentPanY
    const mapX = (viewX - oldDx) / oldScale
    const mapY = (viewY - oldDy) / oldScale
    const newScale = baseScale * targetZoom
    if (!finiteNumber(newScale) || newScale <= 0) return { x: 0, y: 0 }
    const newCenterX = (viewportW - mapW * newScale) / 2
    const newCenterY = (viewportH - mapH * newScale) / 2
    const newPanX = viewX - mapX * newScale - newCenterX
    const newPanY = viewY - mapY * newScale - newCenterY
    if (!finiteNumber(newPanX) || !finiteNumber(newPanY)) return { x: 0, y: 0 }
    return clampPan(newPanX, newPanY, viewportW, viewportH, baseScale, mapW, mapH, targetZoom)
}

function zoomAt(viewX, viewY, viewportW, viewportH, baseScale, mapW, mapH,
                currentZoom, factor, minZoom, maxZoom, currentPanX, currentPanY) {
    if (!finiteNumber(viewX) || !finiteNumber(viewY)
        || !finiteNumber(currentZoom) || !finiteNumber(factor)
        || !finiteNumber(minZoom) || !finiteNumber(maxZoom)
        || !validGeometry(viewportW, viewportH, mapW, mapH, baseScale)
        || factor <= 0 || maxZoom < minZoom) return identityZoom()
    const targetZoom = clampZoom(currentZoom * factor, minZoom, maxZoom)
    if (targetZoom === null) return identityZoom()
    const pan = anchorPan(viewX, viewY, viewportW, viewportH, baseScale, mapW, mapH,
                          targetZoom, currentZoom, currentPanX, currentPanY)
    if (!pan) return identityZoom()
    return { zoom: targetZoom, panX: pan.x, panY: pan.y }
}

// Deterministic region presets. US is the full 1.0x map; Midwest frames the
// canonical map rectangle x=[430,800], y=[120,360], centered at (615,240) at
// 2.4x. Pan is clamped by the same bounds as user zoom.
function regionPreset(region, viewportW, viewportH, baseScale, mapW, mapH) {
    if (region === "US" || region === "us") return identityZoom()
    if (!validGeometry(viewportW, viewportH, mapW, mapH, baseScale)) return identityZoom()
    if (region !== "Midwest" && region !== "midwest") return identityZoom()
    const zoom = 2.4
    const centerX = 615.0
    const centerY = 240.0
    const scale = baseScale * zoom
    const panX = viewportW / 2 - centerX * scale - (viewportW - mapW * scale) / 2
    const panY = viewportH / 2 - centerY * scale - (viewportH - mapH * scale) / 2
    const pan = clampPan(panX, panY, viewportW, viewportH, baseScale, mapW, mapH, zoom)
    return { zoom: zoom, panX: pan.x, panY: pan.y }
}
