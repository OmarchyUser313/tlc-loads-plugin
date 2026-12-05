const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const panel = fs.readFileSync(path.join(root, "plugin", "Panel.qml"), "utf8");
const map = fs.readFileSync(path.join(root, "plugin", "MapCanvas.qml"), "utf8");
const vm = require("node:vm");
function loadModule(file) {
  const context = {};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, "plugin", file), "utf8"), context, { filename: file });
  return context;
}
const zoom = loadModule("map_zoom.js");
const clusters = loadModule("map_clusters.js");

assert.ok(panel.includes('property string viewMode: "Cards"'));
assert.ok(panel.includes('text: "Table"') && panel.includes('text: "Cards"') && panel.includes('text: "Map"'));
assert.ok(panel.includes("mapDetailVisible"));
assert.ok(panel.includes('text: "Open full load details"'));
assert.ok(panel.includes('text: "Close map card"'));
assert.ok(panel.includes("onClicked: root.mapDetailVisible = false"));

assert.ok(map.includes("hoverEnabled: true"));
assert.ok(map.includes("onPositionChanged"));
assert.ok(map.includes("if (!pressed)"));
assert.ok(map.includes("hoveredLoad ="));
assert.ok(map.includes("onExited"));
assert.ok(map.includes("onCanceled"));
assert.ok(map.includes("onEnabledChanged"));
assert.ok(map.includes("WheelHandler"));
assert.ok(map.includes("clusterLoads(out, 26)"));
assert.ok(map.includes("selectedLoad || hoveredLoad"));

const identity = { zoom: 1, panX: 0, panY: 0 };
function isIdentity(value) {
  return value && value.zoom === 1 && value.panX === 0 && value.panY === 0;
}
assert.ok(isIdentity(zoom.zoomAt(1, 1, 0, 600, 0.625, 960, 520, 1, 2, 0, 0)));
assert.ok(isIdentity(zoom.zoomAt(1, 1, 600, 600, 0, 960, 520, 1, 2, 0, 0)));
assert.equal(zoom.regionPreset("Midwest", 600, 600, 0.625, 960, 520).zoom, 2.4);
assert.equal(zoom.regionPreset("US", 600, 600, 0.625, 960, 520).zoom, 1);
assert.equal(clusters.clusterLoads([], 26).length, 0);
assert.equal(clusters.clusterLoads([
  { id: 1, x: 1, y: 1 }, { id: 2, x: 2, y: 2 },
], 26).length, 1);

console.log("A5_CONTRACT_TEST_OK W91_1 W91_2 W91_3");
