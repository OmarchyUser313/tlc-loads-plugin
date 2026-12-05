#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const jsPath = process.argv[2] || path.join(__dirname, "..", "plugin", "map_clusters.js");
const context = {};
vm.createContext(context);
vm.runInContext(fs.readFileSync(jsPath, "utf8"), context, { filename: jsPath });
const C = context;

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

const items = [
    { id: 1, x: 100, y: 100, mapX: 100, mapY: 100, load: { id: 1 } },
    { id: 2, x: 104, y: 103, mapX: 104, mapY: 103, load: { id: 2 } },
    { id: 3, x: 300, y: 220, mapX: 300, mapY: 220, load: { id: 3 } },
    { id: 4, x: 102, y: 98, mapX: 102, mapY: 98, load: { id: 4 } }
];
const clusters = C.clusterLoads(items, 26);
assert(clusters.length === 2, "two clusters");
assert(clusters[0].count === 3 || clusters[1].count === 3, "three + one");
const three = clusters.find(c => c.count === 3);
assert(three && three.loads.map(x => x.id).join(",") === "1,2,4", "deterministic cluster order");
assert(three.x > 100 && three.x < 104 && three.y > 98 && three.y < 103, "average position");
const split = C.clusterLoads(items, 1);
assert(split.length === 4, "radius split");
assert(C.clusterLoads([], 26).length === 0, "empty");
assert(C.clusterLoads(items, 0).length === 0, "zero radius");
assert(C.clusterLoads(items, NaN).length === 0, "NaN radius");
assert(C.nearestCluster(items, 101, 101, 10).id !== undefined, "nearest item");
assert(C.nearestCluster([], 1, 1, 10) === null, "empty nearest");
const selected = C.selectedCluster(clusters, 3);
assert(selected && selected.count === 1, "selected cluster");

console.log(`MAP_CLUSTER_TEST_OK cases=10 clusters=${clusters.length} split=${split.length}`);
