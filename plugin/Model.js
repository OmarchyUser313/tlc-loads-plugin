// Pure display/filter helpers used by Panel.qml. The authoritative CHR check
// and packet write are repeated in plugin/lib/dispatch_core.py; QML never
// approves, books, or sends anything.

var CHR_FIELDS = ["company", "boardPoster", "notes", "brokerEmail", "sourceRef"]
var CHR_PATTERNS = [
  /\bc\.?\s*h\.?\s*robinson\b/i,
  /\bchrobinson\.com\b/i,
  /\bchr\b/i
]
var CONTROL = /[\x00-\x1f\x7f]+/g
var WHITESPACE = /\s+/g
var PROHIBITED = /\bllc\b|l\.l\.c\.|\bbroker(?:s|age|ed|ing)?\b|\bpromis(?:e|es|ed|ing)\b|\bguarante(?:e|es|ed|ing)\b|\bescrow[\s-]+(?:is[\s-]+)?live\b|\blive[\s-]+escrow\b|\bfunds[\s-]+held\b|\bfirst[\s-]+load(?:[\s-]+free)?\b/i
var MONTH_INDEX = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
  dec: 11, december: 11
}
var WEEKDAY_INDEX = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6
}

var GEO_CITIES = {}
var GEO_STATES = {}
var GEO_CITY_INDEX = {}
var GEO_GEOM = null

function setGeoData(cities, states, geometry) {
  GEO_CITIES = cities && typeof cities === "object" ? cities : {}
  GEO_STATES = states && typeof states === "object" ? states : {}
  GEO_GEOM = geometry && typeof geometry === "object" ? geometry : null
  GEO_CITY_INDEX = {}
  for (var key in GEO_CITIES) {
    if (Object.prototype.hasOwnProperty.call(GEO_CITIES, key))
      GEO_CITY_INDEX[key.toLowerCase().trim()] = GEO_CITIES[key]
  }
}

function text(value) {
  return value === null || value === undefined ? "" : String(value)
}

function field(load, names) {
  for (var i = 0; i < names.length; i++) {
    if (load && Object.prototype.hasOwnProperty.call(load, names[i])
        && load[names[i]] !== null && load[names[i]] !== undefined)
      return text(load[names[i]])
  }
  return ""
}

function oneLine(value, cap) {
  var cleaned = text(value).replace(CONTROL, " ").replace(WHITESPACE, " ").trim()
  return cap < 0 ? cleaned : cleaned.slice(0, cap)
}

function isProhibited(value) {
  return PROHIBITED.test(text(value))
}

function safeField(value, cap, fallback) {
  var cleaned = oneLine(value, cap)
  return cleaned === "" || isProhibited(cleaned) ? fallback : cleaned
}

function shareRateText(load) {
  var rate = Number(load && load.rate)
  if (isFinite(rate) && rate > 0) {
    var rendered = rate === Math.floor(rate) ? String(rate) : rate.toFixed(2)
    return "$" + rendered + " posted"
  }
  var note = oneLine(field(load, ["rateNote", "rate_note"]), 80)
  return note === "" || isProhibited(note) ? "Rate not shown" : note
}

function rateText(load) {
  return shareRateText(load)
}

function shareText(load) {
  var result = safeField(
    field(load, ["origin"]) + " → " + field(load, ["dest", "destination"]),
    120, "Lane not shown")
  result += "\n" + safeField(field(load, ["equip", "equipment"]), 40, "Equipment not shown")

  var pickup = safeField(field(load, ["pickup", "pickupDate", "pickup_date"]), 40, "")
  if (pickup !== "") result += " · Pickup " + pickup

  var miles = Number(load && load.miles)
  if (isFinite(miles) && miles > 0) result += " · " + Math.trunc(miles) + " mi"

  result += " · " + shareRateText(load)
  return result
}

var TOLL_LABEL = "Toll road on route — cost not included"
var TOLL_UNKNOWN = "Distance on toll roads not reported"
var ROUTE_ATTRIBUTION = "Route data © OpenStreetMap contributors (ODbL)"
var MAX_MAP_POINTS = 512

function finitePoints(points) {
  var out = []
  if (!points) return out
  for (var i = 0; i < points.length; i++) {
    var point = points[i]
    if (!point || point.length < 2) continue
    var x = Number(point[0])
    var y = Number(point[1])
    if (isFinite(x) && isFinite(y)) out.push([x, y])
  }
  if (out.length <= MAX_MAP_POINTS) return out
  var sampled = []
  var step = (out.length - 1) / (MAX_MAP_POINTS - 1)
  for (var index = 0; index < MAX_MAP_POINTS; index++)
    sampled.push(out[Math.round(index * step)])
  return sampled
}

function trendEntries(value) {
  if (!Array.isArray(value)) return []
  var out = []
  for (var i = 0; i < value.length; i++) {
    var item = value[i]
    if (!item || typeof item !== "object") continue
    var week = item.week
    var medianRate = Number(item.medianRate)
    if (typeof week !== "string" || week === "" || !isFinite(medianRate)) continue
    out.push({ week: week, medianRate: medianRate })
  }
  return out
}

function tollLines(route) {
  if (!route || route.hasTolls !== true) return []
  var miles = route.tollMiles === null || route.tollMiles === undefined
    ? NaN : Number(route.tollMiles)
  var detail = isFinite(miles) && miles > 0
    ? "≈ " + String(Math.round(miles * 10) / 10) + " mi on toll roads"
    : TOLL_UNKNOWN
  return [TOLL_LABEL, detail]
}

function routeSummary(route) {
  if (!route) return {}
  var miles = route.miles === null || route.miles === undefined ? NaN : Number(route.miles)
  var minutes = route.driveMinutes === null || route.driveMinutes === undefined
    ? NaN : Number(route.driveMinutes)
  return {
    miles: isFinite(miles) ? miles : null,
    driveMinutes: isFinite(minutes) ? Math.trunc(minutes) : null,
    mode: text(route.mode),
    truckProfile: route.truckProfile || {},
    originApprox: route.originApprox === true,
    destApprox: route.destApprox === true,
    osmExtractDate: text(route.osmExtractDate),
    attribution: text(route.attribution) || ROUTE_ATTRIBUTION,
    tollLines: tollLines(route)
  }
}

function ratesSummary(rates) {
  if (!rates) return {}
  function number(value) {
    var parsed = value === null || value === undefined ? NaN : Number(value)
    return isFinite(parsed) ? parsed : null
  }
  return {
    n: Number(rates.n) || 0,
    sufficient: rates.sufficient === true,
    median: number(rates.median),
    min: number(rates.min),
    max: number(rates.max),
    rpm: rates.rpm || {},
    trend: trendEntries(rates.trend),
    trendNote: text(rates.trendNote),
    message: text(rates.message),
    disclaimer: text(rates.disclaimer)
  }
}

function saferCleanName(value) {
  return text(value)
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:l\.?\s*l\.?\s*c\.?|llc|inc|incorporated|corp|corporation|co|company)\.?\s*$/i, " ")
    .replace(/[^A-Za-z0-9 &.'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
}

function saferUrl(load) {
  if (!load) return "https://safer.fmcsa.dot.gov/CompanySnapshot.aspx"
  var dot = field(load, ["dot", "brokerDot"]).replace(/[^0-9]/g, "")
  if (dot !== "") return "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
    + "&query_type=queryCarrierSnapshot&query_param=DOT_NBR&query_string=" + dot
  var mc = field(load, ["mc", "brokerMc"]).replace(/[^0-9]/g, "")
  if (mc !== "") return "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
    + "&query_type=queryCarrierSnapshot&query_param=MC_MX&query_string=" + mc
  var keys = ["originPoster", "company", "boardPoster"]
  for (var i = 0; i < keys.length; i++) {
    var name = saferCleanName(load[keys[i]])
    if (name !== "") return "https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY"
      + "&query_type=queryCarrierSnapshot&query_param=NAME&query_string="
      + encodeURIComponent(name)
  }
  return "https://safer.fmcsa.dot.gov/CompanySnapshot.aspx"
}

function saferAllowed(url) {
  var value = text(url)
  if (value.indexOf("@") !== -1) return false
  return /^https:\/\/safer\.fmcsa\.dot\.gov(?:[/?#]|$)/.test(value)
}

function factoring(url) {
  var value = text(url).trim()
  return /^https:\/\/app\.calocapital\.io\/?#\/funding$/.test(value) ? value : ""
}

function chrMatches(load) {
  var found = []
  for (var i = 0; i < CHR_FIELDS.length; i++) {
    var name = CHR_FIELDS[i]
    var names = [name]
    if (name === "boardPoster") names = ["boardPoster", "board_poster"]
    if (name === "brokerEmail") names = ["brokerEmail", "broker_email"]
    if (name === "sourceRef") names = ["sourceRef", "source_ref"]
    var value = field(load, names)
    if (!value) continue
    for (var p = 0; p < CHR_PATTERNS.length; p++) {
      if (CHR_PATTERNS[p].test(value)) {
        found.push(name)
        break
      }
    }
  }
  return found
}

function chrDetected(load) {
  return chrMatches(load).length > 0
}

function normalizeEquipment(value) {
  return text(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim()
}

function equipmentOf(load) {
  return normalizeEquipment(field(load, ["equip", "equipment"]))
}

function parseLengthFt(value) {
  if (value === null || value === undefined) return null
  var s = String(value).toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim()
  if (!s) return null
  if (/(^|[\s,(])[+-]\s*\d/.test(s)) return null
  var nums = s.match(/\d+(?:\.\d+)?/g)
  if (!nums || !nums.length) return null
  var n = Math.max.apply(null, nums.map(Number))
  if (!isFinite(n) || n <= 0) return null
  if (/\bin(?:ch(?:es)?)?\b/.test(s) && !/\bft\b|'/.test(s)) n = n / 12
  if (n > 80) return null
  return Math.round(n * 10) / 10
}

function parseWeightLbs(value) {
  if (value === null || value === undefined) return null
  var s = String(value).toLowerCase().replace(/,/g, "").replace(/\s+/g, " ").trim()
  if (!s) return null
  if (/(^|[\s,(])[+-]\s*\d/.test(s)) return null
  var m = s.match(/(\d+(?:\.\d+)?)\s*k\b/)
  if (m) {
    var k = Number(m[1]) * 1000
    if (!isFinite(k) || k <= 0 || k > 2147483647) return null
    return Math.round(k)
  }
  m = s.match(/(\d+(?:\.\d+)?)/)
  if (!m) return null
  var n = Number(m[1])
  if (!isFinite(n) || n <= 0) return null
  if (/\btons?\b/.test(s)) n *= 2000
  return isFinite(n) ? Math.round(n) : null
}

function classifyLoadSize(load) {
  var text = [
    field(load, ["notes"]),
    field(load, ["commodity"]),
    field(load, ["equip", "equipment"]),
    field(load, ["truckLength", "truck_length"]),
    field(load, ["weight", "weight_lbs"])
  ].filter(Boolean).join(" ").toLowerCase()
  if (/\b(ltl|partial|less\s+than\s+(?:a\s+)?truckload)\b/.test(text)) return "LTL"
  if (/\b(ftl|full\s+truckload|full\s+load|truckload|tl)\b/.test(text)) return "TL"

  var weight = parseWeightLbs(field(load, ["weight_lbs", "weight"]))
  var length = parseLengthFt(field(load, ["length_ft", "truckLength", "truck_length"]))
  if (weight !== null && weight >= 30000) return "TL"
  if (length !== null && length >= 48) return "TL"
  if (weight !== null && weight <= 15000) return "LTL"
  if (length !== null && length <= 26) return "LTL"
  var equip = equipmentOf(load)
  if (/\b(box truck|hotshot)\b/.test(equip)) return "LTL"
  if (/\b(dry van|reefer|flatbed|power only)\b/.test(equip)) return "TL"
  return ""
}

function parseWeightNumber(value) {
  var n = Number(value)
  return isFinite(n) && n > 0 ? n : null
}

function rpmOf(load) {
  var rate = parseWeightNumber(load && load.rate)
  var miles = milesForLoad(load)
  if (rate === null || miles === null || miles <= 0) return null
  var result = rate / miles
  return isFinite(result) && result > 0 ? result : null
}

function pad2(n) { return n < 10 ? "0" + n : String(n) }

function isoDate(y, m, d) {
  return String(y) + "-" + pad2(m + 1) + "-" + pad2(d)
}

function localIso(date) {
  var d = date instanceof Date ? date : new Date()
  return String(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate())
}

function nyDateString(now) {
  var d = now instanceof Date ? now : new Date()
  try {
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(d)
    var y = "", m = "", day = ""
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type === "year") y = parts[i].value
      else if (parts[i].type === "month") m = parts[i].value
      else if (parts[i].type === "day") day = parts[i].value
    }
    if (y && m && day) return y + "-" + m + "-" + day
  } catch (e) { /* fall through */ }
  return localIso(d)
}

function shiftIsoDays(iso, days) {
  var b = String(iso).split("-")
  var dt = new Date(Date.UTC(Number(b[0]), Number(b[1]) - 1, Number(b[2]) + days))
  return String(dt.getUTCFullYear()) + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate())
}

function parsePickupIso(input, todayIso) {
  if (typeof input !== "string") return null
  var raw = input.trim()
  if (!raw) return null
  var explicitYear = null
  var yearMatch = /,?\s*\b((?:19|20)\d{2})\b\s*$/.exec(raw)
  if (yearMatch) {
    explicitYear = Number(yearMatch[1])
    raw = raw.slice(0, yearMatch.index) + raw.slice(yearMatch.index + yearMatch[0].length)
  }
  var tokens = raw.toLowerCase().replace(/[^a-z0-9\s,]/g, " ").split(/[\s,]+/).filter(Boolean)
  var weekday = null
  var month = null
  var day = null
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i]
    if (weekday === null && Object.prototype.hasOwnProperty.call(WEEKDAY_INDEX, t)) {
      weekday = WEEKDAY_INDEX[t]
      continue
    }
    if (month === null && Object.prototype.hasOwnProperty.call(MONTH_INDEX, t)) {
      month = MONTH_INDEX[t]
      continue
    }
    if (day === null && /^\d{1,2}$/.test(t)) {
      var n = Number(t)
      if (n >= 1 && n <= 31) day = n
    }
  }
  if (month === null || day === null) return null
  var check = new Date(Date.UTC(2000, month, day))
  if (check.getUTCMonth() !== month || check.getUTCDate() !== day) return null

  var baseIso = (typeof todayIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(todayIso))
    ? todayIso : nyDateString()
  var currentYear = Number(baseIso.slice(0, 4))
  var years = explicitYear !== null
    ? [explicitYear]
    : [currentYear - 1, currentYear, currentYear + 1, currentYear + 2]
  var candidates = []
  for (var y = 0; y < years.length; y++) {
    var candidate = new Date(Date.UTC(years[y], month, day))
    if (candidate.getUTCMonth() !== month || candidate.getUTCDate() !== day) continue
    if (weekday !== null && candidate.getUTCDay() !== weekday) continue
    candidates.push(isoDate(years[y], month, day))
  }
  if (!candidates.length) return null
  if (explicitYear !== null) return candidates[0]

  var low = shiftIsoDays(baseIso, -180)
  var high = shiftIsoDays(baseIso, 180)
  var bounded = candidates.filter(function (value) { return value >= low && value <= high })
  if (!bounded.length) return null
  var pool = bounded
  var future = pool.filter(function (value) { return value >= baseIso }).sort()
  return future.length ? future[0] : pool.slice().sort().pop()
}

function pickupVisible(load, window, todayIso) {
  var key = text(window).toLowerCase()
  if (!key || key === "all") return true
  var pickup = parsePickupIso(field(load, ["pickup", "pickupDate", "pickup_date"]), todayIso)
  if (!pickup) return true
  var baseIso = /^\d{4}-\d{2}-\d{2}$/.test(text(todayIso)) ? todayIso : nyDateString()
  var first = baseIso
  var last = baseIso
  if (key === "tomorrow") {
    first = shiftIsoDays(baseIso, 1)
    last = first
  } else if (key === "next 3 days") {
    first = baseIso
    last = shiftIsoDays(baseIso, 2)
  } else if (key !== "today") {
    return text(field(load, ["pickup", "pickupDate", "pickup_date"])).toLowerCase().indexOf(key) >= 0
  }
  return pickup >= first && pickup <= last
}

function searchText(load) {
  return [
    field(load, ["origin"]),
    field(load, ["dest", "destination"]),
    field(load, ["equip", "equipment"]),
    field(load, ["company", "brokerCompany", "broker_company"]),
    field(load, ["commodity"]),
    field(load, ["truckLength", "truck_length"]),
    field(load, ["status"]),
    field(load, ["id"])
  ].join(" ").toLowerCase()
}

function loadRated(load) {
  return parseWeightNumber(load && load.rate) !== null
}

function matchesAdvanced(load, query, equipment, ratedOnly, options) {
  var tokens = text(query).trim().toLowerCase().split(/\s+/).filter(Boolean)
  var haystack = searchText(load)
  for (var i = 0; i < tokens.length; i++) {
    if (haystack.indexOf(tokens[i]) === -1) return false
  }
  var wanted = normalizeEquipment(equipment)
  if (wanted && wanted !== "all" && equipmentOf(load) !== wanted) return false
  if (ratedOnly && !loadRated(load)) return false
  if (options.loadSize && options.loadSize !== "All"
      && classifyLoadSize(load) !== options.loadSize) return false
  return true
}

function filterPostsWithStats(posts, query, equipment, ratedOnly, order, options) {
  options = options || {}
  var loadSize = options.loadSize || "All"
  var pickupWindow = options.pickupWindow || "All"
  var maxLength = options.maxLengthFt === "" || options.maxLengthFt === undefined
    || options.maxLengthFt === null ? 53 : Number(options.maxLengthFt)
  var maxWeight = options.maxWeightLbs === "" || options.maxWeightLbs === undefined
    || options.maxWeightLbs === null ? 48000 : Number(options.maxWeightLbs)
  if (!isFinite(maxLength)) maxLength = 53
  if (!isFinite(maxWeight)) maxWeight = 48000
  var lengthActive = maxLength < 53
  var weightActive = maxWeight < 48000
  var minRpm = options.minRpm === "" || options.minRpm === undefined
    || options.minRpm === null ? null : Number(options.minRpm)
  if (!isFinite(minRpm) || minRpm <= 0) minRpm = null
  var origin = text(options.origin).trim()
  var dest = text(options.dest).trim()
  var originRadius = options.originRadius === "" || options.originRadius === undefined
    || options.originRadius === null ? 0 : Number(options.originRadius)
  var destRadius = options.destRadius === "" || options.destRadius === undefined
    || options.destRadius === null ? 0 : Number(options.destRadius)
  if (!isFinite(originRadius) || originRadius < 0) originRadius = 0
  if (!isFinite(destRadius) || destRadius < 0) destRadius = 0
  var todayIso = /^\d{4}-\d{2}-\d{2}$/.test(text(options.todayIso))
    ? options.todayIso : nyDateString()
  var stats = { blankLengthHidden: 0, blankWeightHidden: 0 }
  var out = []

  for (var i = 0; i < (posts || []).length; i++) {
    var load = posts[i]
    if (!matchesAdvanced(load, query, equipment, ratedOnly, { loadSize: loadSize })) continue
    if (origin !== "") {
      var loadOrigin = field(load, ["origin"])
      var exactOrigin = placeMatches(loadOrigin, origin)
      if (!exactOrigin) {
        if (originRadius <= 0) continue
        var deadhead = deadheadMiles(origin, loadOrigin)
        if (deadhead === null || deadhead > originRadius) continue
      }
    }
    if (dest !== "") {
      var loadDest = field(load, ["dest", "destination"])
      var exactDest = placeMatches(loadDest, dest)
      if (destRadius > 0) {
        var anchor = coordsOf(dest)
        var point = coordsOf(loadDest)
        if (anchor && point) {
          var distance = haversineMiles(anchor, point)
          if (isFinite(distance) && distance > destRadius) continue
        } else if (!exactDest) {
          continue
        }
      } else if (!exactDest) {
        continue
      }
    }
    if (lengthActive) {
      var length = parseLengthFt(field(load, ["truckLength", "truck_length", "length_ft"]))
      if (length === null) { stats.blankLengthHidden += 1; continue }
      if (length > maxLength) continue
    }
    if (weightActive) {
      var weight = parseWeightLbs(field(load, ["weight", "weight_lbs"]))
      if (weight === null) { stats.blankWeightHidden += 1; continue }
      if (weight > maxWeight) continue
    }
    if (minRpm !== null) {
      var rpm = rpmOf(load)
      if (rpm === null || rpm < minRpm) continue
    }
    if (!pickupVisible(load, pickupWindow, todayIso)) continue
    out.push(load)
  }

  var decorated = out.map(function (value, index) {
    return {
      value: value,
      index: index,
      age: Number(value && value.postedMinutesAgo),
      rate: Number(value && value.rate),
      rpm: rpmOf(value),
      pickup: parsePickupIso(field(value, ["pickup", "pickupDate", "pickup_date"]), todayIso),
      miles: milesForLoad(value),
      deadhead: origin === "" ? null : deadheadMiles(origin, field(value, ["origin"]))
    }
  })
  decorated.sort(function (a, b) {
    var delta = 0
    if (order === "Highest Rate") {
      var ar = isFinite(a.rate) ? a.rate : 0
      var br = isFinite(b.rate) ? b.rate : 0
      delta = br - ar
    } else if (order === "Best $/mi") {
      if (a.rpm === null && b.rpm === null) delta = 0
      else if (a.rpm === null) return 1
      else if (b.rpm === null) return -1
      else delta = b.rpm - a.rpm
    } else if (order === "Pickup Soonest") {
      if (a.pickup === null && b.pickup === null) delta = 0
      else if (a.pickup === null) return 1
      else if (b.pickup === null) return -1
      else delta = a.pickup < b.pickup ? -1 : a.pickup > b.pickup ? 1 : 0
    } else if (order === "Shortest Haul") {
      var am = isFinite(a.miles) ? a.miles : 0
      var bm = isFinite(b.miles) ? b.miles : 0
      delta = am - bm
    } else if (order === "Shortest Deadhead") {
      var ad = deadheadSortValue(a.value, origin)
      var bd = deadheadSortValue(b.value, origin)
      delta = ad - bd
    } else {
      var aa = isFinite(a.age) && a.age >= 0 ? a.age : Number.MAX_SAFE_INTEGER
      var ba = isFinite(b.age) && b.age >= 0 ? b.age : Number.MAX_SAFE_INTEGER
      delta = aa - ba
    }
    if (delta !== 0) return delta
    return a.index - b.index
  })
  return { posts: decorated.map(function (entry) { return entry.value }), stats: stats }
}

function filterPosts(posts, query, equipment, ratedOnly, order, options) {
  return filterPostsWithStats(posts, query, equipment, ratedOnly, order, options).posts
}

function pickupRank(value) {
  var iso = parsePickupIso(text(value), nyDateString())
  return iso ? Number(iso.replace(/-/g, "")) : Number.MAX_SAFE_INTEGER
}

function counts(posts) {
  var result = {
    all: 0, powerOnly: 0, boxTruck: 0, dryVan: 0,
    reefer: 0, flatbed: 0, hotshot: 0, rated: 0
  }
  for (var i = 0; i < (posts || []).length; i++) {
    var load = posts[i]
    result.all++
    var eq = equipmentOf(load)
    if (eq === "power only") result.powerOnly++
    if (eq === "box truck") result.boxTruck++
    if (eq === "dry van") result.dryVan++
    if (eq === "reefer") result.reefer++
    if (eq === "flatbed") result.flatbed++
    if (eq === "hotshot") result.hotshot++
    if (loadRated(load)) result.rated++
  }
  return result
}

function approver(load, operatorChrConfirmed) {
  return (chrDetected(load) || operatorChrConfirmed === true) ? "nicholas" : "burnie"
}

function approverLabel(load, operatorChrConfirmed) {
  return approver(load, operatorChrConfirmed) === "nicholas"
    ? "Pending specialist approval — C.H. Robinson load"
    : "Pending dispatch-desk approval"
}

function packetFor(load, action, operatorChrConfirmed, operatorReviewConfirmed, operatorNotes) {
  var matches = chrMatches(load)
  return {
    schemaVersion: 1,
    schema: "trackwell.dispatch-packet.v1",
    action: action,
    status: "ready_for_review",
    loadId: load && load.id,
    origin: oneLine(field(load, ["origin"]), 120),
    destination: oneLine(field(load, ["dest", "destination"]), 120),
    pickupDate: oneLine(field(load, ["pickup", "pickupDate", "pickup_date"]), 40),
    equipment: oneLine(field(load, ["equip", "equipment"]), 40),
    rateDisplay: shareRateText(load),
    ratePromised: false,
    outboundSent: false,
    brokerCompany: oneLine(field(load, ["company", "brokerCompany", "broker_company"]), 120),
    boardPoster: oneLine(field(load, ["boardPoster", "board_poster"]), 120),
    sourceRef: oneLine(field(load, ["sourceRef", "source_ref"]), 120),
    chrDetected: matches.length > 0,
    chrMatches: matches,
    operatorChrConfirmed: operatorChrConfirmed === true,
    operatorReviewConfirmed: operatorReviewConfirmed === true,
    requiredApprover: approver(load, operatorChrConfirmed),
    operatorNotes: oneLine(operatorNotes, 500)
  }
}

function isValidPoint(point) {
  return !!point && isFinite(point.lat) && isFinite(point.lng)
    && point.lat >= -90 && point.lat <= 90
    && point.lng >= -180 && point.lng <= 180
}

function haversineMiles(from, to) {
  if (!isValidPoint(from) || !isValidPoint(to)) return NaN
  var rad = Math.PI / 180
  var dLat = (to.lat - from.lat) * rad
  var dLng = (to.lng - from.lng) * rad
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(from.lat * rad) * Math.cos(to.lat * rad)
    * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  if (!isFinite(h)) return NaN
  return 2 * 3958.7613 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))))
}

function coordsOf(place) {
  var raw = text(place).trim().toLowerCase()
  if (!raw) return null
  var exact = GEO_CITY_INDEX[raw]
  if (exact && exact.length >= 2) return { lat: Number(exact[0]), lng: Number(exact[1]) }
  var match = /^(.*),\s*([a-z]{2})$/.exec(raw)
  if (match) {
    var state = match[2].toUpperCase()
    var city = GEO_CITY_INDEX[match[1].trim() + ", " + match[2]]
    if (city && city.length >= 2) return { lat: Number(city[0]), lng: Number(city[1]) }
    var center = GEO_STATES[state]
    if (center && center.length >= 2) return { lat: Number(center[0]), lng: Number(center[1]) }
  }
  if (raw.length === 2) {
    var stateCenter = GEO_STATES[raw.toUpperCase()]
    if (stateCenter && stateCenter.length >= 2)
      return { lat: Number(stateCenter[0]), lng: Number(stateCenter[1]) }
  }
  return null
}

function estRoadMiles(from, to) {
  if (!isValidPoint(from) || !isValidPoint(to)) return null
  var straight = haversineMiles(from, to)
  if (!isFinite(straight) || straight < 0) return null
  var rounded = Math.floor(straight * 1.18 + 0.5)
  return isFinite(rounded) && rounded >= 0 ? rounded : null
}

function deadheadMiles(fromPlace, toPlace) {
  return estRoadMiles(coordsOf(fromPlace), coordsOf(toPlace))
}

function deadheadSortValue(load, origin) {
  var value = deadheadMiles(origin, field(load, ["origin"]))
  return value === null || !isFinite(value) ? 0 : value
}

function exactCityCoords(place) {
  var raw = text(place).trim().toLowerCase()
  if (!raw) return null
  var value = GEO_CITY_INDEX[raw]
  if (!value || value.length < 2) return null
  return { lat: Number(value[0]), lng: Number(value[1]) }
}

function projectPoint(lat, lng) {
  var safeLat = Math.max(24.5, Math.min(49.5, Number(lat)))
  var safeLng = Math.max(-125, Math.min(-66.5, Number(lng)))
  return {
    x: Math.round(22 + (safeLng + 125) / 58.5 * 916),
    y: Math.round(22 + (49.5 - safeLat) / 25 * 476)
  }
}

function mapPointForPlace(place) {
  var point = coordsOf(place)
  if (!point) return null
  var projected = projectPoint(point.lat, point.lng)
  projected.lat = point.lat
  projected.lng = point.lng
  return projected
}

function pointInPolygon(x, y, ring) {
  if (!ring || ring.length < 6) return false
  var inside = false
  var n = ring.length
  for (var i = 0, j = n - 2; i < n; j = i, i += 2) {
    var ay = Number(ring[i + 1]), by = Number(ring[j + 1])
    if ((ay > y) !== (by > y)) {
      var ax = Number(ring[i]), bx = Number(ring[j])
      var denominator = by - ay
      if (Math.abs(denominator) < 1e-9) denominator = 1e-9
      if (x < (bx - ax) * (y - ay) / denominator + ax) inside = !inside
    }
  }
  return inside
}

function stateAt(x, y) {
  if (!GEO_GEOM || !GEO_GEOM.states) return ""
  for (var abbr in GEO_GEOM.states) {
    if (!Object.prototype.hasOwnProperty.call(GEO_GEOM.states, abbr)) continue
    var rings = GEO_GEOM.states[abbr] || []
    for (var i = 0; i < rings.length; i++) {
      if (pointInPolygon(Number(x), Number(y), rings[i])) return abbr
    }
  }
  return ""
}

function radiusPixels(lat, radiusMiles) {
  var miles = Number(radiusMiles)
  if (!isFinite(miles) || miles <= 0) return 0
  var safeLat = Math.max(-80, Math.min(80, Number(lat)))
  var milesPerDegree = 69.172 * Math.cos(safeLat * Math.PI / 180)
  var pixelsPerDegree = (960 - 44) / 58.5
  return Math.max(1, Math.min(1440, miles * pixelsPerDegree / Math.max(0.05, milesPerDegree)))
}

function milesForLoad(load) {
  var posted = Number(load && load.miles)
  if (isFinite(posted) && posted > 0) return posted
  return estRoadMiles(coordsOf(field(load, ["origin"])), coordsOf(field(load, ["dest", "destination"])))
}

function placeMatches(value, query) {
  var textValue = text(value).trim().toLowerCase()
  var wanted = text(query).trim().toLowerCase()
  if (!wanted) return true
  if (textValue.indexOf(wanted) >= 0) return true
  var parts = textValue.split(",")
  return parts[0].trim() === wanted || (parts.length > 1 && parts[1].trim() === wanted)
}

function coordinate(load, key) {
  var value = load && load[key]
  if (value === null || value === undefined || value === "") return NaN
  var number = Number(value)
  return isFinite(number) ? number : NaN
}

function pointFrom(load, destination) {
  return {
    lat: coordinate(load, destination ? "destLat" : "originLat"),
    lng: coordinate(load, destination ? "destLng" : "originLng")
  }
}

function cityOf(place) {
  return text(place).split(",")[0].trim()
}

function stateOf(place) {
  var parts = text(place).split(",")
  return parts.length > 1 ? parts[parts.length - 1].trim().toUpperCase() : ""
}

function pickupDate(value, today) {
  today = today instanceof Date ? today : new Date()
  var iso = parsePickupIso(text(value), localIso(today))
  if (!iso) return null
  var parts = iso.split("-")
  var date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  if (date.getFullYear() !== Number(parts[0]) || date.getMonth() !== Number(parts[1]) - 1
      || date.getDate() !== Number(parts[2])) return null
  return date
}

function backhauls(seed, posts, today, windowDays, radiusMiles) {
  today = today || new Date()
  windowDays = windowDays === undefined ? 7 : windowDays
  radiusMiles = radiusMiles === undefined ? 100 : radiusMiles
  var result = []
  var seedId = Number(seed && seed.id)
  var destCity = cityOf(field(seed, ["dest", "destination"]))
  var destState = stateOf(field(seed, ["dest", "destination"]))
  if (destCity === "" || destState === "") return result
  var validRadius = isFinite(radiusMiles) && radiusMiles > 0
  var from = validRadius ? pointFrom(seed, true) : { lat: NaN, lng: NaN }
  var fromValid = validRadius && isValidPoint(from)
  if (validRadius && !fromValid) {
    var fallbackFrom = exactCityCoords(field(seed, ["dest", "destination"]))
    if (fallbackFrom) { from = fallbackFrom; fromValid = isValidPoint(from) }
  }
  var windowEnd = new Date(today.getTime())
  windowEnd.setDate(windowEnd.getDate() + windowDays)
  var seedEquipment = field(seed, ["equip", "equipment"]).trim().toLowerCase()

  for (var i = 0; i < (posts || []).length; i++) {
    var load = posts[i]
    if (Number(load && load.id) === seedId) continue
    var equip = field(load, ["equip", "equipment"]).trim().toLowerCase()
    if (seedEquipment !== "" && equip !== seedEquipment) continue
    var originCity = cityOf(field(load, ["origin"]))
    var originState = stateOf(field(load, ["origin"]))
    var exact = originCity.toLowerCase() === destCity.toLowerCase()
      && originState.toLowerCase() === destState.toLowerCase()
    var sameState = originState.toLowerCase() === destState.toLowerCase()
    var hasDistance = false
    var distance = 0
    if (fromValid) {
      var candidate = pointFrom(load, false)
      if (!isValidPoint(candidate)) {
        var fallbackCandidate = exactCityCoords(field(load, ["origin"]))
        if (fallbackCandidate) candidate = fallbackCandidate
      }
      if (isValidPoint(candidate)) {
        var rawDistance = haversineMiles(from, candidate)
        if (isFinite(rawDistance)) {
          if (rawDistance > radiusMiles) continue
          hasDistance = true
          distance = Math.round(rawDistance * 10) / 10
        }
      }
    }
    if (!hasDistance && !sameState) continue
    var pickup = pickupDate(field(load, ["pickup", "pickupDate", "pickup_date"]), today)
    if (pickup && pickup > windowEnd) continue
    result.push({
      load: load,
      exactCity: exact,
      sameState: sameState,
      pickupKnown: !!pickup,
      hasDistance: hasDistance,
      distanceMiles: hasDistance ? distance : null,
      fallback: !hasDistance
    })
  }

  result.sort(function(a, b) {
    if (a.fallback !== b.fallback) return a.fallback ? 1 : -1
    if (a.hasDistance && b.hasDistance && a.distanceMiles !== b.distanceMiles)
      return a.distanceMiles - b.distanceMiles
    if (a.exactCity !== b.exactCity) return a.exactCity ? -1 : 1
    var rankA = pickupRank(field(a.load, ["pickup", "pickupDate", "pickup_date"]))
    var rankB = pickupRank(field(b.load, ["pickup", "pickupDate", "pickup_date"]))
    if (rankA !== rankB) return rankA - rankB
    return (Number(b.load && b.load.rate) || 0) - (Number(a.load && a.load.rate) || 0)
  })
  return result
}

if (typeof module !== "undefined") {
  module.exports = {
    chrMatches: chrMatches,
    chrDetected: chrDetected,
    rateText: rateText,
    shareText: shareText,
    tollLines: tollLines,
    routeSummary: routeSummary,
    ratesSummary: ratesSummary,
    finitePoints: finitePoints,
    trendEntries: trendEntries,
    MAX_MAP_POINTS: MAX_MAP_POINTS,
    saferUrl: saferUrl,
    saferAllowed: saferAllowed,
    factoring: factoring,
    filterPosts: filterPosts,
    filterPostsWithStats: filterPostsWithStats,
    counts: counts,
    parseLengthFt: parseLengthFt,
    parseWeightLbs: parseWeightLbs,
    classifyLoadSize: classifyLoadSize,
    parsePickupIso: parsePickupIso,
    pickupVisible: pickupVisible,
    rpmOf: rpmOf,
    nyDateString: nyDateString,
    approver: approver,
    approverLabel: approverLabel,
    packetFor: packetFor,
    oneLine: oneLine,
    isValidPoint: isValidPoint,
    haversineMiles: haversineMiles,
    setGeoData: setGeoData,
    coordsOf: coordsOf,
    exactCityCoords: exactCityCoords,
    projectPoint: projectPoint,
    mapPointForPlace: mapPointForPlace,
    pointInPolygon: pointInPolygon,
    stateAt: stateAt,
    radiusPixels: radiusPixels,
    estRoadMiles: estRoadMiles,
    deadheadMiles: deadheadMiles,
    deadheadSortValue: deadheadSortValue,
    milesForLoad: milesForLoad,
    placeMatches: placeMatches,
    cityOf: cityOf,
    stateOf: stateOf,
    pickupDate: pickupDate,
    pickupRank: pickupRank,
    backhauls: backhauls
  }
}
