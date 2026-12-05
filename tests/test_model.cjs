const assert = require("node:assert/strict");
const Model = require("../plugin/Model.js");

const base = {
  id: 333,
  origin: "Chicago, IL",
  dest: "Laredo, TX",
  pickup: "2026-12-02",
  equip: "Power Only",
  rate: 0,
  rateNote: "Rate not shown",
  company: "One Way Trailers",
  boardPoster: "One Way Trailers",
  notes: "Power Only, 53 ft",
  brokerEmail: "ops@example.com",
  sourceRef: "123LB 12/01 pull",
};

assert.equal(Model.chrDetected(base), false);
assert.equal(Model.approver(base, false), "burnie");
assert.equal(Model.approverLabel(base, false), "Pending dispatch-desk approval");
assert.equal(Model.rateText(base), "Rate not shown");
assert.equal(Model.rateText({ ...base, rate: 3400 }), "$3400 posted");

["company", "boardPoster", "notes", "brokerEmail", "sourceRef"].forEach((field) => {
  const load = { ...base, [field]: "C.H. Robinson" };
  assert.equal(Model.chrDetected(load), true, field);
  assert.ok(Model.chrMatches(load).includes(field), field);
  assert.equal(Model.approver(load, false), "nicholas", field);
  assert.equal(Model.approverLabel(load, false), "Pending specialist approval — C.H. Robinson load");
});

assert.equal(Model.approver(base, true), "nicholas");
assert.equal(Model.approverLabel(base, true), "Pending specialist approval — C.H. Robinson load");

const posts = [
  base,
  { ...base, id: 400, origin: "Detroit, MI", dest: "Nashville, TN", equip: "Box Truck", rate: 500 },
  { ...base, id: 401, equip: "Power Only", rate: 1200 },
];
const counts = Model.counts(posts);
assert.deepEqual(counts, {
  all: 3, powerOnly: 2, boxTruck: 1, dryVan: 0,
  reefer: 0, flatbed: 0, hotshot: 0, rated: 2
});
assert.equal(Model.filterPosts(posts, "", "Power Only", false, "Newest").length, 2);
assert.equal(Model.filterPosts(posts, "", "All", true, "Highest Rate")[0].id, 401);
assert.equal(Model.filterPosts(posts, "detroit", "All", false, "Newest").length, 1);

const packet = Model.packetFor(base, "dispatch_initiate", false, true, "notes");
assert.equal(packet.requiredApprover, "burnie");
assert.equal(packet.ratePromised, false);
assert.equal(packet.outboundSent, false);
assert.equal(packet.status, "ready_for_review");

// Search parity: exact fields, AND tokens, commodity, no notes/rateNote.
const searchPosts = [
  { ...base, id: 501, commodity: "General freight", notes: "needle", status: "Open" },
  { ...base, id: 502, commodity: "Produce", notes: "other", status: "Open" },
];
assert.equal(Model.filterPosts(searchPosts, "general freight", "All", false, "Newest").length, 1);
assert.equal(Model.filterPosts(searchPosts, "columbus general", "All", false, "Newest").length, 0);
assert.equal(Model.filterPosts([{ ...base, id: 503, origin: "Columbus, OH", commodity: "General freight" }],
  "columbus general", "All", false, "Newest").length, 1);
assert.equal(Model.filterPosts(searchPosts, "needle", "All", false, "Newest").length, 0);
assert.equal(Model.filterPosts(searchPosts, "rate not shown", "All", false, "Newest").length, 0);
assert.equal(Model.filterPosts([{ ...base, equip: "Power_Only" }], "", "Power Only", false, "Newest").length, 1);
assert.equal(Model.filterPosts([{ ...base, equip: "power-only" }], "", "Power Only", false, "Newest").length, 1);

// Newest uses postedMinutesAgo (unknown last); pickup uses month/day; ties stable.
const ages = [
  { ...base, id: 601, postedMinutesAgo: 5 },
  { ...base, id: 602, postedMinutesAgo: 1 },
  { ...base, id: 603 },
];
assert.deepEqual(Model.filterPosts(ages, "", "All", false, "Newest").map((p) => p.id), [602, 601, 603]);
assert.deepEqual(Model.filterPosts([
  { ...base, id: 611, pickup: "Fri Dec 11" },
  { ...base, id: 612, pickup: "Thu Dec 3" },
  { ...base, id: 613, pickup: "" },
], "", "All", false, "Pickup Soonest").map((p) => p.id), [612, 611, 613]);
assert.deepEqual(Model.filterPosts([
  { ...base, id: 621, postedMinutesAgo: 5 },
  { ...base, id: 622, postedMinutesAgo: 5 },
], "", "All", false, "Newest").map((p) => p.id), [621, 622]);

// Non-radius parity: parsers, classification, pickup windows, stats and five sorts.
assert.equal(Model.parseLengthFt("96 in"), 8);
assert.equal(Model.parseLengthFt("53 ft"), 53);
assert.equal(Model.parseLengthFt("81 ft"), null);
assert.equal(Model.parseWeightLbs("24k"), 24000);
assert.equal(Model.parseWeightLbs("12 tons"), 24000);
assert.equal(Model.parseWeightLbs("48,000 lbs"), 48000);
assert.equal(Model.classifyLoadSize({ notes: "LTL partial", weight: "60000" }), "LTL");
assert.equal(Model.classifyLoadSize({ notes: "FTL full load", truckLength: "20 ft" }), "TL");
assert.equal(Model.classifyLoadSize({ weight: "30000" }), "TL");
assert.equal(Model.classifyLoadSize({ truckLength: "26 ft" }), "LTL");
assert.equal(Model.classifyLoadSize({ equip: "Hotshot" }), "LTL");
assert.equal(Model.classifyLoadSize({ equip: "Reefer" }), "TL");
assert.equal(Model.classifyLoadSize({ equip: "Dry Van" }), "TL");
assert.equal(Model.classifyLoadSize({ equip: "Flatbed" }), "TL");
assert.equal(Model.classifyLoadSize({ equip: "Power Only" }), "TL");
assert.equal(Model.classifyLoadSize({}), "");
assert.equal(Model.parsePickupIso("Fri Jan 1", "2026-12-31"), "2027-01-01");
assert.equal(Model.parsePickupIso("Thu Feb 29", "2024-02-28"), "2024-02-29");
assert.equal(Model.parsePickupIso("Sun Mar 8", "2026-03-07"), "2026-03-08");
assert.equal(Model.parsePickupIso("Sun Nov 1", "2026-10-31"), "2026-11-01");
assert.equal(Model.parsePickupIso("Mon Jan 1", "2026-12-31"), null);
assert.equal(Model.parsePickupIso("Feb 30", "2026-12-31"), null);
assert.equal(Model.parsePickupIso("soon", "2026-12-02"), null);

const windowLoads = [
  { ...base, id: 631, pickup: "Wed Dec 30" },
  { ...base, id: 632, pickup: "Thu Dec 31" },
  { ...base, id: 633, pickup: "Fri Jan 1" },
  { ...base, id: 634, pickup: "Sat Jan 2" },
  { ...base, id: 635, pickup: "soon" },
];
assert.deepEqual(Model.filterPosts(windowLoads, "", "All", false, "Newest", {
  pickupWindow: "Today", todayIso: "2026-12-30"
}).map((p) => p.id), [631, 635]);
assert.deepEqual(Model.filterPosts(windowLoads, "", "All", false, "Newest", {
  pickupWindow: "Next 3 Days", todayIso: "2026-12-30"
}).map((p) => p.id), [631, 632, 633, 635]);

const lengthLoads = [
  { ...base, id: 641, truckLength: "", weight: "" },
  { ...base, id: 642, truckLength: "40 ft", weight: "30000" },
  { ...base, id: 643, truckLength: "60 ft", weight: "50000" },
];
const lengthResult = Model.filterPostsWithStats(lengthLoads, "", "All", false, "Newest", {
  maxLengthFt: "52", todayIso: "2026-12-30"
});
assert.deepEqual(lengthResult.posts.map((p) => p.id), [642]);
assert.equal(lengthResult.stats.blankLengthHidden, 1);
assert.equal(lengthResult.stats.blankWeightHidden, 0);
const weightResult = Model.filterPostsWithStats(lengthLoads, "", "All", false, "Newest", {
  maxWeightLbs: "40000", todayIso: "2026-12-30"
});
assert.deepEqual(weightResult.posts.map((p) => p.id), [642]);
assert.equal(weightResult.stats.blankWeightHidden, 1);
const rpmResult = Model.filterPostsWithStats([
  { ...base, id: 651, rate: 100, miles: 10 },
  { ...base, id: 652, rate: 100, miles: 0 },
], "", "All", false, "Newest", { minRpm: "5", todayIso: "2026-12-30" });
assert.deepEqual(rpmResult.posts.map((p) => p.id), [651]);

const sortLoads = [
  { ...base, id: 661, rate: 100, miles: 100, postedMinutesAgo: 30, pickup: "Fri Jan 1" },
  { ...base, id: 662, rate: 0, miles: 0, postedMinutesAgo: 1, pickup: "Wed Dec 30" },
  { ...base, id: 663, rate: 2000, miles: 100, postedMinutesAgo: 10, pickup: "Thu Dec 31" },
  { ...base, id: 664, rate: 100, miles: 50, postedMinutesAgo: 20, pickup: "soon" },
];
const sortOpts = { todayIso: "2026-12-30" };
assert.deepEqual(Model.filterPosts(sortLoads, "", "All", false, "Newest", sortOpts).map((p) => p.id), [662, 663, 664, 661]);
assert.deepEqual(Model.filterPosts(sortLoads, "", "All", false, "Highest Rate", sortOpts).map((p) => p.id), [663, 661, 664, 662]);
assert.deepEqual(Model.filterPosts(sortLoads, "", "All", false, "Best $/mi", sortOpts).map((p) => p.id), [663, 664, 661, 662]);
assert.deepEqual(Model.filterPosts(sortLoads, "", "All", false, "Pickup Soonest", sortOpts).map((p) => p.id), [662, 663, 661, 664]);
assert.deepEqual(Model.filterPosts(sortLoads, "", "All", false, "Shortest Haul", sortOpts).map((p) => p.id), [662, 664, 661, 663]);

// Share/copy: exact two-line format, caps, controls, prohibited fields, no contact.
const shareLoad = {
  ...base,
  id: 701,
  origin: "Detroit, MI",
  dest: "Nashville, TN",
  pickup: "Wed Dec 2",
  miles: 536,
  rate: 1450,
  company: "Example Company",
  brokerPhone: "555-0100",
  brokerEmail: "ops@example.com",
  rateNote: "",
};
assert.equal(Model.shareText(shareLoad),
  "Detroit, MI → Nashville, TN\nPower Only · Pickup Wed Dec 2 · 536 mi · $1450 posted");
assert.ok(!Model.shareText(shareLoad).includes("555-0100"));
assert.ok(!Model.shareText(shareLoad).includes("ops@example.com"));
assert.ok(!Model.shareText(shareLoad).includes("Example Company"));

const hostile = {
  ...shareLoad,
  rate: 0,
  rateNote: "Call now\n\u0007 LLC broker guarantee promise " + "x".repeat(400),
};
const hostileShare = Model.shareText(hostile);
assert.equal(hostileShare.split("\n").length, 2);
assert.ok(hostileShare.includes("Rate not shown"));
assert.ok(!/llc|broker|guarantee|promise/i.test(hostileShare));

const variants = [
  "live-escrow", "live escrow", "escrow live", "funds-held",
  "first-load", "first-load free", "guaranteed", "guarantees",
  "promises", "promised", "brokers", "brokerage", "L.L.C.",
];
for (const variant of variants) {
  assert.ok(!/llc|broker|guarantee|promise|escrow|funds|first/i.test(
    Model.shareText({ ...shareLoad, rate: 0, rateNote: "prefix " + variant })), variant);
  assert.ok(Model.shareText({ ...shareLoad, origin: "prefix " + variant }).includes("Lane not shown"), variant);
  assert.ok(Model.shareText({ ...shareLoad, dest: "prefix " + variant }).includes("Lane not shown"), variant);
  assert.ok(Model.shareText({ ...shareLoad, equip: "prefix " + variant }).includes("Equipment not shown"), variant);
  assert.ok(!/llc|broker|guarantee|promise|escrow|funds|first/i.test(
    Model.shareText({ ...shareLoad, pickup: "prefix " + variant })), variant);
}

const packetHostile = Model.packetFor({
  ...shareLoad,
  rate: 0,
  rateNote: "bad\n\u0007 live-escrow " + "x".repeat(400),
  company: "brokerage\n" + "y".repeat(400),
  boardPoster: "promises\n" + "z".repeat(400),
  sourceRef: "funds-held\n" + "q".repeat(400),
}, "dispatch_initiate", false, true, "notes\n\u0007 " + "n".repeat(600));
assert.equal(packetHostile.rateDisplay, "Rate not shown");
assert.ok(packetHostile.operatorNotes.length <= 500);
assert.ok(!/\u0000|\u0001|\u0007|\u001f|\u007f/.test(JSON.stringify(packetHostile)));
assert.ok(!("brokerPhone" in packetHostile));
assert.ok(!("brokerEmail" in packetHostile));
assert.equal(packetHostile.ratePromised, false);
assert.equal(packetHostile.outboundSent, false);
assert.equal(packetHostile.status, "ready_for_review");

// Backhaul/GeoMath parity.
const seed = {
  ...base,
  id: 10,
  origin: "Detroit, MI",
  dest: "Nashville, TN",
  equip: "Box Truck",
  pickup: "Wed Dec 2",
};
const candidates = [
  { ...seed, id: 1, origin: "Nashville, TN", dest: "Detroit, MI", pickup: "Thu Dec 3" },
  { ...seed, id: 2, origin: "Memphis, TN", dest: "Chicago, IL", pickup: "Fri Dec 4" },
  { ...seed, id: 3, origin: "Knoxville, TN", dest: "Atlanta, GA", pickup: "Fri Dec 11" },
  { ...seed, id: 4, origin: "Louisville, KY", dest: "Detroit, MI", pickup: "Thu Dec 3" },
  { ...seed, id: 5, origin: "Nashville, TN", dest: "Detroit, MI", equip: "Power Only" },
  { ...seed, id: 10 },
];
const found = Model.backhauls(seed, candidates, new Date(2026, 11, 2));
assert.deepEqual(found.map((m) => m.load.id), [1, 2]);
assert.equal(found[0].exactCity, true);
assert.equal(found[1].sameState, true);

const unknownPickup = Model.backhauls(seed, [
  { ...seed, id: 6, origin: "Nashville, TN", pickup: "" },
  { ...seed, id: 7, origin: "Nashville, TN", pickup: "Thu Dec 3" },
], new Date(2026, 11, 2));
assert.deepEqual(unknownPickup.map((m) => m.load.id), [7, 6]);
assert.equal(unknownPickup[1].fallback, true);

const nearSeed = { ...seed, destLat: 36.1718, destLng: -86.785 };
const near = { ...seed, id: 8, origin: "Nashville, TN", originLat: 36.1718, originLng: -86.785 };
const far = { ...seed, id: 9, origin: "Memphis, TN", originLat: 35.109, originLng: -89.9675 };
const noCoords = { ...seed, id: 11, origin: "Knoxville, TN" };
const located = Model.backhauls(nearSeed, [near, far, noCoords], new Date(2026, 11, 2));
assert.deepEqual(located.map((m) => m.load.id), [8, 11]);
assert.equal(located[0].distanceMiles, 0);
assert.equal(located[1].fallback, true);
assert.ok(Number.isNaN(Model.haversineMiles({ lat: 95, lng: 0 }, { lat: 36, lng: -86 })));
assert.ok(Number.isNaN(Model.haversineMiles({ lat: 36, lng: 200 }, { lat: 36, lng: -86 })));
assert.ok(Number.isNaN(Model.haversineMiles({ lat: NaN, lng: 0 }, { lat: 36, lng: -86 })));
assert.ok(Number.isFinite(Model.haversineMiles({ lat: 36, lng: -86 }, { lat: 42, lng: -83 })));

const invalidCoords = { ...seed, id: 12, origin: "Nashville, TN", originLat: 95, originLng: 200 };
const invalidLocated = Model.backhauls(nearSeed, [invalidCoords], new Date(2026, 11, 2));
assert.equal(invalidLocated.length, 1);
assert.equal(invalidLocated[0].fallback, true);
for (const radius of [0, -10, NaN, Infinity]) {
  const result = Model.backhauls(nearSeed, [invalidCoords], new Date(2026, 11, 2), 7, radius);
  assert.equal(result.length, 1);
  assert.equal(result[0].fallback, true);
}
assert.ok(Model.pickupDate("Thu Dec 3 8:00 AM", new Date(2026, 11, 2)) instanceof Date);
assert.equal(Model.pickupDate("soon", new Date(2026, 11, 2)), null);
assert.equal(Model.pickupDate("Feb 30", new Date(2026, 11, 2)), null);

// GEO-0 bundle, radius filters, estimated miles, deadhead and backhauls.
const fs = require("node:fs");
const crypto = require("node:crypto");
const geoRoot = require("node:path").join(__dirname, "..", "plugin", "geo");
const citiesBytes = fs.readFileSync(require("node:path").join(geoRoot, "cities.json"));
const geomBytes = fs.readFileSync(require("node:path").join(geoRoot, "state-geom.json"));
const noticeBytes = fs.readFileSync(require("node:path").join(geoRoot, "NOTICE-GEO.txt"));
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
assert.equal(sha(citiesBytes), "40ed5f0054212bc94ed40fe60061527e468911c273a30e8419623b0c98556d06");
assert.equal(sha(geomBytes), "5b152b4feddf36931e8258e2d71f4636c9423220af16a43d067dc787ad1d4474");
assert.equal(sha(noticeBytes), "615a7d89e58138bd424ac7c1f39014514fd8a5269a1b5371331cf03d757b4407");
const cityData = JSON.parse(citiesBytes.toString("utf8"));
const stateData = JSON.parse(geomBytes.toString("utf8"));
Model.setGeoData(cityData.cities, cityData.states, stateData);
assert.ok(Model.coordsOf("Detroit, MI"));
assert.ok(Model.coordsOf("Nowhere, MI"));
assert.equal(Model.coordsOf("Nowhere, ZZ"), null);
assert.ok(Model.placeMatches("Detroit, MI", "detroit"));
const detroit = Model.coordsOf("Detroit, MI");
const nashville = Model.coordsOf("Nashville, TN");
const straight = Model.haversineMiles(detroit, nashville);
assert.ok(straight > 450 && straight < 650);
const road = Model.estRoadMiles(detroit, nashville);
assert.ok(road > straight);
assert.equal(Model.milesForLoad({ origin: "Detroit, MI", dest: "Nashville, TN" }), road);
assert.equal(Model.milesForLoad({ origin: "Detroit, MI", dest: "Nashville, TN", miles: 536 }), 536);

const geoLoads = [
  { ...base, id: 801, origin: "Detroit, MI", dest: "Nashville, TN", rate: 5000 },
  { ...base, id: 802, origin: "Cleveland, OH", dest: "Nashville, TN", rate: 1200 },
  { ...base, id: 803, origin: "Atlanta, GA", dest: "Miami, FL", rate: 1500 },
];
assert.deepEqual(Model.filterPosts(geoLoads, "", "All", false, "Newest", {
  origin: "Detroit, MI", originRadius: "250", todayIso: "2026-12-03"
}).map((p) => p.id), [801, 802]);
assert.deepEqual(Model.filterPosts(geoLoads, "", "All", false, "Newest", {
  dest: "Nashville, TN", todayIso: "2026-12-03"
}).map((p) => p.id), [801, 802]);
assert.deepEqual(Model.filterPosts(geoLoads, "", "All", false, "Shortest Deadhead", {
  origin: "Detroit, MI", originRadius: "10000", todayIso: "2026-12-03"
}).map((p) => p.id), [801, 802, 803]);
assert.equal(Model.filterPosts(geoLoads, "", "All", false, "Best $/mi", {
  todayIso: "2026-12-03"
})[0].id, 801);

const geoBackhauls = Model.backhauls(seed, [
  { ...seed, id: 811, origin: "Nowhere, TN", dest: "Detroit, MI" },
  { ...seed, id: 812, origin: "Miami, FL", dest: "Detroit, MI" },
], new Date(2026, 11, 2), 7, 100);
assert.deepEqual(geoBackhauls.map((m) => m.load.id), [811]);
assert.equal(geoBackhauls[0].hasDistance, false);
assert.equal(geoBackhauls[0].fallback, true);
assert.equal(geoBackhauls[0].exactCity, false);


// Full plugin geometry, projection and hit-testing.
assert.equal(Object.keys(stateData.states).length, 49);
assert.equal(Object.keys(stateData.lakes).length, 5);
assert.equal(stateData.viewBox[0], 960);
assert.equal(stateData.viewBox[1], 520);
assert.deepEqual(Model.projectPoint(49.5, -125), { x: 22, y: 22 });
assert.deepEqual(Model.projectPoint(24.5, -66.5), { x: 938, y: 498 });
assert.deepEqual(Model.projectPoint(40, -100), { x: 413, y: 203 });
const detroitMap = Model.mapPointForPlace("Detroit, MI");
assert.ok(detroitMap && detroitMap.x > 0 && detroitMap.x < 960);
assert.ok(Model.radiusPixels(42.3, 250) > Model.radiusPixels(42.3, 50));
assert.equal(Model.pointInPolygon(5, 5, [0, 0, 10, 0, 10, 10, 0, 10]), true);
assert.equal(Model.pointInPolygon(15, 5, [0, 0, 10, 0, 10, 10, 0, 10]), false);
assert.equal(Model.stateAt(Model.projectPoint(31, -99).x, Model.projectPoint(31, -99).y), "TX");
assert.equal(Model.stateAt(-1, -1), "");
assert.equal(Model.exactCityCoords("Nowhere, TN"), null);
assert.equal(Model.exactCityCoords("Nashville, TN").lat, 36.1718);
const unknownDeadhead = { ...base, id: 901, origin: "Nowhere, ZZ" };
const validDeadhead = { ...base, id: 902, origin: "Detroit, MI" };
assert.equal(Model.deadheadSortValue(unknownDeadhead, "Nashville, TN"), 0);
assert.ok(Model.deadheadSortValue(validDeadhead, "Nashville, TN") > 0);
assert.ok(Model.deadheadSortValue(unknownDeadhead, "Nashville, TN")
  < Model.deadheadSortValue(validDeadhead, "Nashville, TN"));
const unmappedDeadhead = { ...base, id: 901, origin: "Nashville, TN / Unmapped" };
assert.equal(Model.placeMatches(unmappedDeadhead.origin, "Nashville, TN"), true);
assert.equal(Model.coordsOf(unmappedDeadhead.origin), null);
const deadheadOpts = {
  origin: "Nashville, TN", originRadius: "1000", todayIso: "2026-12-03"
};
assert.deepEqual(Model.filterPosts([validDeadhead, unmappedDeadhead], "", "All", false,
  "Shortest Deadhead", deadheadOpts).map((p) => p.id), [901, 902]);
assert.deepEqual(Model.filterPosts([unmappedDeadhead, validDeadhead], "", "All", false,
  "Shortest Deadhead", deadheadOpts).map((p) => p.id), [901, 902]);
assert.deepEqual(Model.filterPosts([validDeadhead, unknownDeadhead], "", "All", false,
  "Shortest Deadhead", { ...deadheadOpts, originRadius: "0" }).map((p) => p.id), []);
assert.deepEqual(Model.filterPosts([validDeadhead, unknownDeadhead], "", "All", false,
  "Shortest Deadhead", deadheadOpts).map((p) => p.id), [902]);
assert.deepEqual(Model.filterPosts([validDeadhead], "", "All", false,
  "Shortest Deadhead", { ...deadheadOpts, originRadius: "0" }).map((p) => p.id), []);
const noCoord = { ...base, id: 899, origin: "Nowhere, ZZ", dest: "Nowhere, ZZ", miles: 0 };
assert.deepEqual(Model.filterPosts([{ ...base, id: 898, miles: 100 }, noCoord],
  "", "All", false, "Shortest Haul", { todayIso: "2026-12-03" }).map((p) => p.id), [899, 898]);

// Sentry 79: signed values, huge k, strict/pickup rollover, saved-only stats shape.
assert.equal(Model.parseLengthFt("-53 ft"), null);
assert.equal(Model.parseLengthFt("+53 ft"), null);
assert.equal(Model.parseWeightLbs("-45000"), null);
assert.equal(Model.parseWeightLbs("+45,000"), null);
assert.equal(Model.parseWeightLbs("999999999999k"), null);
assert.equal(Model.parsePickupIso("Thu Dec 31", "2027-01-01"), "2026-12-31");
assert.equal(Model.parsePickupIso("Jul 1", "2026-12-30"), null);
assert.equal(Model.parsePickupIso("Feb 29", "2027-03-01"), null);
const savedSubset = [{ ...lengthLoads[0], id: 821 }];
const savedStats = Model.filterPostsWithStats(savedSubset, "", "All", false, "Newest", {
  maxLengthFt: "52", todayIso: "2026-12-30"
});
assert.equal(savedStats.stats.blankLengthHidden, 1);

// Route/toll/SAFER/factoring parity.
const tollRoute = { hasTolls: true, tollMiles: 36.24 };
assert.deepEqual(Model.tollLines(tollRoute),
  ["Toll road on route — cost not included", "≈ 36.2 mi on toll roads"]);
assert.ok(!Model.tollLines(tollRoute).join(" ").includes("$"));
assert.equal(Model.tollLines({ hasTolls: true })[1], "Distance on toll roads not reported");
assert.deepEqual(Model.tollLines({ hasTolls: false }), []);
assert.equal(Model.finitePoints([[1, 2], [NaN, 3], [4, Infinity], [5, 6]]).length, 2);
assert.equal(Model.finitePoints([[1, 2]]).length, 1);
assert.equal(Model.MAX_MAP_POINTS, 512);
const boundaryPoints = Array.from({ length: Model.MAX_MAP_POINTS },
  (_, i) => [i, i + 1]);
const boundedBoundary = Model.finitePoints(boundaryPoints);
assert.equal(boundedBoundary.length, Model.MAX_MAP_POINTS);
assert.deepEqual(boundedBoundary[0], [0, 1]);
assert.deepEqual(boundedBoundary[boundedBoundary.length - 1],
  [Model.MAX_MAP_POINTS - 1, Model.MAX_MAP_POINTS]);
const oversizedPoints = Array.from({ length: 5000 }, (_, i) => [i, i + 1]);
const boundedOversized = Model.finitePoints(oversizedPoints);
assert.ok(boundedOversized.length <= Model.MAX_MAP_POINTS);
assert.deepEqual(boundedOversized[0], [0, 1]);
assert.deepEqual(boundedOversized[boundedOversized.length - 1], [4999, 5000]);
const mixedPoints = oversizedPoints.concat([[NaN, 4], [5, Infinity], [1]]);
const boundedMixed = Model.finitePoints(mixedPoints);
assert.ok(boundedMixed.length <= Model.MAX_MAP_POINTS);
assert.deepEqual(boundedMixed[0], [0, 1]);
assert.deepEqual(boundedMixed[boundedMixed.length - 1], [4999, 5000]);

const trend = Model.ratesSummary({
  n: 8, sufficient: true,
  trend: [
    { week: "2026-W47", medianRate: 2150 },
    { week: "2026-W48", medianRate: 2200 },
    { week: "bad", medianRate: "not-a-number" },
    { medianRate: 3 },
    null,
  ],
  trendNote: "Observed weekly medians.",
});
assert.deepEqual(trend.trend, [
  { week: "2026-W47", medianRate: 2150 },
  { week: "2026-W48", medianRate: 2200 },
]);
assert.equal(trend.trendNote, "Observed weekly medians.");
assert.deepEqual(Model.ratesSummary({ trend: null }).trend, []);
assert.deepEqual(Model.ratesSummary({ trend: "up" }).trend, []);

assert.equal(Model.saferUrl({ dot: "DOT 123", mc: "MC-9" }),
  "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
  + "&query_type=queryCarrierSnapshot&query_param=DOT_NBR&query_string=123");
assert.equal(Model.saferUrl({ mc: "MC-9" }),
  "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
  + "&query_type=queryCarrierSnapshot&query_param=MC_MX&query_string=9");
const saferName = Model.saferUrl({ originPoster: "Acme Logistics, Inc. (Chicago)" });
assert.ok(saferName.includes("query_param=NAME"));
assert.ok(saferName.includes("Acme%20Logistics"));
assert.equal(Model.saferAllowed(saferName), true);
assert.equal(Model.saferAllowed("https://evil.example/x"), false);
assert.equal(Model.saferAllowed("https://user@safer.fmcsa.dot.gov/x"), false);
assert.equal(Model.saferAllowed("https://safer.fmcsa.dot.gov/CompanySnapshot.aspx"), true);

const factoringValid = "https://app.calocapital.io/#/funding";
assert.equal(Model.factoring(factoringValid), factoringValid);
["http://app.calocapital.io/#/funding",
 "https://evil.example/#/funding",
 "https://app.calocapital.io:443/#/funding",
 "https://user@app.calocapital.io/#/funding",
 "https://app.calocapital.io/?x=1#/funding",
 "https://app.calocapital.io/#/other"].forEach((url) => {
  assert.equal(Model.factoring(url), "", url);
});

console.log("model-js: assertions passed");
