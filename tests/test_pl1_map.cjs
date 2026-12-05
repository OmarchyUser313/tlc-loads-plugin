#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const context = {};
vm.createContext(context);
for (const file of ["plugin/geo/geo-data.js", "plugin/Model.js", "plugin/map_clusters.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}
context.setGeoData(context.CITIES, context.STATES, context.STATE_GEOM);

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

const places = [
    ["Detroit, MI", "Nashville, TN"],
    ["Chicago, IL", "Dallas, TX"],
    ["Atlanta, GA", "Miami, FL"],
];
const loads = places.map(([origin, dest], index) => ({ id: index + 1, origin, dest }));
const projected = loads.map((load) => {
    const point = context.mapPointForPlace(load.origin);
    assert(point && Number.isFinite(point.x) && Number.isFinite(point.y),
        `projection failed for ${load.origin}`);
    return { id: load.id, x: point.x, y: point.y, mapX: point.x, mapY: point.y, load };
});
const clusters = context.clusterLoads(projected, 26);
assert(clusters.length >= 2, "realistic fixture must produce clusters");
const allCount = clusters.reduce((sum, cluster) => sum + cluster.count, 0);
assert(allCount === loads.length, "all projected loads must cluster");
for (const cluster of clusters) {
    assert(Number.isFinite(cluster.x) && Number.isFinite(cluster.y), "finite cluster position");
    assert(cluster.x >= 0 && cluster.x <= 960 && cluster.y >= 0 && cluster.y <= 520,
        "cluster inside 960x520 map frame");
}

const detroit = context.mapPointForPlace("Detroit, MI");
const nashville = context.mapPointForPlace("Nashville, TN");
const arc = { from: detroit, to: nashville };
assert(Number.isFinite(arc.from.x - arc.to.x) && Number.isFinite(arc.from.y - arc.to.y),
    "lane arc has finite delta");

const mapCanvas = fs.readFileSync(path.join(root, "plugin/MapCanvas.qml"), "utf8");
assert(mapCanvas.includes("width <= 0 || height <= 0 || !hasViewport()"),
    "non-zero viewport guard");
assert(mapCanvas.includes("Model.setGeoData"), "map seeds geo index");
assert(mapCanvas.includes("clusterLoads(out, 26)"), "cluster path");
assert(mapCanvas.includes("routePoints"), "route overlay path");

console.log(`PL1_MAP_TEST_OK loads=${loads.length} clusters=${clusters.length} all=${allCount}`);
