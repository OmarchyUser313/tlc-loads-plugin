#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const jsPath = process.argv[2] || path.join(__dirname, "..", "plugin", "map_zoom.js");
const source = fs.readFileSync(jsPath, "utf8");
const context = {};
vm.createContext(context);
vm.runInContext(source, context, { filename: jsPath });
const M = context;

function assert(condition, message) {
    if (!condition) throw new Error(message);
}
function close(a, b, epsilon = 1e-9) {
    return Math.abs(a - b) <= epsilon;
}
function screenPoint(viewX, viewY, viewportW, viewportH, base, zoom, panX, panY) {
    const scale = base * zoom;
    const dx = (viewportW - 960 * scale) / 2 + panX;
    const dy = (viewportH - 520 * scale) / 2 + panY;
    return { x: (viewX - dx) / scale, y: (viewY - dy) / scale };
}

const base = M.baseScaleFor(600, 600, 960, 520);
assert(close(base, 0.625), "base scale");

assert(close(M.wheelFactor(120, 0), 1.2), "wheel up");
assert(close(M.wheelFactor(-120, 0), 1.0 / 1.2), "wheel down");
assert(close(M.wheelFactor(0, 15), 1.2), "pixel delta");
assert(close(M.wheelFactor(0, 0), 1.0), "zero delta");
assert(close(M.wheelFactor(NaN, 0), 1.0), "NaN delta");
assert(close(M.wheelFactor(Infinity, 0), 1.0), "infinite delta");
assert(close(M.wheelFactor(0, Infinity), 1.0), "infinite pixel delta");

let r = M.zoomAt(300, 300, 600, 600, base, 960, 520, 1.0, 1.2, 1.0, 6.0, 0, 0);
assert(r && close(r.zoom, 1.2), "first zoom in");
r = M.zoomAt(300, 300, 600, 600, base, 960, 520, 6.0, 1.2, 1.0, 6.0, 0, 0);
assert(r && close(r.zoom, 6.0), "upper clamp");
r = M.zoomAt(300, 300, 600, 600, base, 960, 520, 1.0, 0.01, 1.0, 6.0, 0, 0);
assert(r && close(r.zoom, 1.0), "lower clamp");

const before = screenPoint(300, 300, 600, 600, base, 1.0, 0, 0);
r = M.zoomAt(300, 300, 600, 600, base, 960, 520, 1.0, 2.0, 1.0, 6.0, 0, 0);
const after = screenPoint(300, 300, 600, 600, base, r.zoom, r.panX, r.panY);
assert(close(before.x, after.x) && close(before.y, after.y), "anchor invariance at 1x");
const before2 = screenPoint(320, 280, 600, 600, base, 2.0, 0, 0);
r = M.zoomAt(320, 280, 600, 600, base, 960, 520, 2.0, 1.2, 1.0, 6.0, 0, 0);
const after2 = screenPoint(320, 280, 600, 600, base, r.zoom, r.panX, r.panY);
assert(close(before2.x, after2.x) && close(before2.y, after2.y), "anchor invariance at 2x");

const clamped = M.clampPan(9999, 9999, 600, 600, base, 960, 520, 2.0);
assert(clamped && close(clamped.x, 300) && close(clamped.y, 25), "pan clamps");
const reset = M.clampPan(9999, 9999, 600, 600, base, 960, 520, 1.0);
assert(reset && close(reset.x, 0) && close(reset.y, 0), "pan reset at 1x");

function identity(r, label) {
    assert(r && close(r.zoom, 1) && close(r.panX, 0) && close(r.panY, 0), label);
}
identity(M.zoomAt(NaN, 300, 600, 600, base, 960, 520, 1, 1.2, 1, 6, 0, 0), "NaN x");
identity(M.zoomAt(300, 300, 600, 600, base, 960, 520, 1, Infinity, 1, 6, 0, 0), "Infinity factor");
identity(M.zoomAt(300, 300, 600, 600, base, 960, 520, 1, 0, 1, 6, 0, 0), "zero factor");
identity(M.zoomAt(1, 1, 0, 600, 0.625, 960, 520, 1, 2, 1, 6, 0, 0), "zero viewport");
identity(M.zoomAt(1, 1, 600, 0, 0.625, 960, 520, 1, 2, 1, 6, 0, 0), "zero viewport height");
identity(M.zoomAt(1, 1, 600, 600, 0, 960, 520, 1, 2, 1, 6, 0, 0), "zero baseScale");
identity(M.zoomAt(1, 1, 600, 600, 0.625, 0, 520, 1, 2, 1, 6, 0, 0), "zero map width");
identity(M.zoomAt(1, 1, 600, 600, 0.625, 960, 520, 1, -0.5, 1, 6, 0, 0), "negative factor");
identity(M.zoomAt(1, 1, 600, 600, 0.625, 960, 520, 1, 2, 6, 1, 0, 0), "reversed zoom bounds");
const invalidPan = M.clampPan(Infinity, 0, 600, 600, base, 960, 520, 2);
assert(invalidPan && close(invalidPan.x, 0) && close(invalidPan.y, 0), "nonfinite pan resets");
const zeroPan = M.clampPan(1, 1, 0, 0, 0.625, 960, 520, 2);
assert(zeroPan && close(zeroPan.x, 0) && close(zeroPan.y, 0), "zero viewport pan resets");
assert(M.anchorPan(1, 1, 0, 600, 0.625, 960, 520, 2, 1, 0, 0).x === 0, "zero viewport anchor resets");
const midwest = M.regionPreset("Midwest", 600, 600, base, 960, 520);
assert(midwest && close(midwest.zoom, 2.4), "midwest preset zoom");
assert(midwest.panX >= -300 && midwest.panX <= 300, "midwest pan x bound");
const us = M.regionPreset("US", 600, 600, base, 960, 520);
assert(us && close(us.zoom, 1) && close(us.panX, 0) && close(us.panY, 0), "US preset");

console.log("MAP_ZOOM_TEST_OK cases=24");
