import QtQuick
import Quickshell
import qs.Commons
import qs.Ui
import "Model.js" as Model
import "geo/geo-data.js" as GeoData
import "map_zoom.js" as MapZoom
import "map_clusters.js" as MapClusters

Item {
    id: root
    property var loads: []
    property string originText: ""
    property int originRadiusMiles: 0
    property var selectedLoad: null
    property int selectedLoadId: -1
    property var hoveredLoad: null
    property var routePoints: []
    property bool routeFallback: false
    property string activeRegion: "US"
    signal loadClicked(var load)
    signal stateClicked(string state)
    implicitHeight: 300
    clip: true

    property real zoom: 1.0
    property real panX: 0
    property real panY: 0
    readonly property real minZoom: 1.0
    readonly property real maxZoom: 6.0
    readonly property real zoomStep: 1.2

    Component.onCompleted: {
        // Panel and MapCanvas can complete in either order. Seed the shared
        // city index here as well so early paint/loads changes cannot leave the
        // map permanently blank.
        Model.setGeoData(GeoData.CITIES, GeoData.STATES, GeoData.STATE_GEOM)
        canvas.requestPaint()
    }
    onVisibleChanged: if (visible) canvas.requestPaint()
    onLoadsChanged: {
        canvas.requestPaint()
        if (visible) canvas.requestPaint()
    }
    onSelectedLoadChanged: canvas.requestPaint()
    onSelectedLoadIdChanged: canvas.requestPaint()
    onHoveredLoadChanged: canvas.requestPaint()
    onRoutePointsChanged: canvas.requestPaint()
    onRouteFallbackChanged: canvas.requestPaint()
    onZoomChanged: canvas.requestPaint()
    onPanXChanged: canvas.requestPaint()
    onPanYChanged: canvas.requestPaint()
    onWidthChanged: canvas.requestPaint()
    onHeightChanged: canvas.requestPaint()

    function baseScale() {
        if (!isFinite(width) || !isFinite(height) || width <= 0 || height <= 0) return 0
        var s = Math.min(width / 960, height / 520)
        return isFinite(s) && s > 0 ? s : 0
    }
    function hasViewport() { return baseScale() > 0 }
    function mapScale() {
        var base = baseScale()
        if (!(base > 0)) return 0
        var bounded = Math.min(maxZoom, Math.max(minZoom, zoom))
        var s = base * bounded
        return isFinite(s) && s > 0 ? s : 0
    }
    function mapDx() {
        var s = mapScale()
        return s > 0 ? (width - 960 * s) / 2 + panX : width / 2
    }
    function mapDy() {
        var s = mapScale()
        return s > 0 ? (height - 520 * s) / 2 + panY : height / 2
    }
    function toScreenX(x) { return mapDx() + x * mapScale() }
    function toScreenY(y) { return mapDy() + y * mapScale() }

    function applyResult(result) {
        if (!result || !isFinite(result.zoom) || !isFinite(result.panX) || !isFinite(result.panY)) return false
        zoom = Math.min(maxZoom, Math.max(minZoom, result.zoom))
        panX = result.panX
        panY = result.panY
        return true
    }
    function zoomAt(x, y, angle, pixel) {
        var factor = MapZoom.wheelFactor(angle, pixel)
        if (!isFinite(factor) || factor === 1.0) return false
        return applyResult(MapZoom.zoomAt(x, y, width, height, baseScale(), 960, 520,
            zoom, factor, minZoom, maxZoom, panX, panY))
    }
    function zoomBy(factor, x, y) {
        return applyResult(MapZoom.zoomAt(x, y, width, height, baseScale(), 960, 520,
            zoom, factor, minZoom, maxZoom, panX, panY))
    }
    function applyRegion(region) {
        activeRegion = region === "Midwest" ? "Midwest" : "US"
        return applyResult(MapZoom.regionPreset(activeRegion, width, height, baseScale(), 960, 520))
    }
    function resetZoom() {
        applyRegion(activeRegion)
    }
    function panBy(dx, dy) {
        if (!isFinite(dx) || !isFinite(dy)) return
        var p = MapZoom.clampPan(panX + dx, panY + dy, width, height, baseScale(), 960, 520, zoom)
        if (!p || !isFinite(p.panX) || !isFinite(p.panY)) return
        panX = p.panX
        panY = p.panY
    }
    function clusterItems() {
        var out = []
        for (var i = 0; i < loads.length; i++) {
            var load = loads[i]
            var p = Model.mapPointForPlace(load.origin)
            if (!p) continue
            out.push({ id: Number(load.id), load: load, x: toScreenX(p.x), y: toScreenY(p.y),
                       mapX: p.x, mapY: p.y })
        }
        return MapClusters.clusterLoads(out, 26)
    }
    function clusterAt(x, y) {
        return MapClusters.nearestCluster(clusterItems(), x, y, 26)
    }
    function activeSelectedId() {
        if (selectedLoad) return Number(selectedLoad.id)
        return selectedLoadId >= 0 ? Number(selectedLoadId) : -1
    }

    Canvas {
        id: canvas
        anchors.fill: parent
        renderStrategy: Canvas.Immediate
        Component.onCompleted: requestPaint()
        onVisibleChanged: if (visible) requestPaint()
        onPaint: {
            if (width <= 0 || height <= 0 || !hasViewport()) return
            var ctx = getContext("2d")
            if (!ctx) return
            var s = mapScale(), ox = mapDx(), oy = mapDy()
            if (!(s > 0) || !isFinite(s)) return
            function px(x) { return ox + x * s }
            function py(y) { return oy + y * s }
            ctx.clearRect(0, 0, width, height)
            ctx.fillStyle = "#081723"
            ctx.fillRect(0, 0, width, height)

            var key, i, j, pts, rings
            for (key in GeoData.LAKES) {
                if (!Object.prototype.hasOwnProperty.call(GeoData.LAKES, key)) continue
                pts = GeoData.LAKES[key]
                if (!pts || pts.length < 6) continue
                ctx.beginPath()
                ctx.moveTo(px(pts[0]), py(pts[1]))
                for (i = 2; i < pts.length; i += 2) ctx.lineTo(px(pts[i]), py(pts[i + 1]))
                ctx.closePath()
                ctx.fillStyle = "#0e2b3a"
                ctx.fill()
                ctx.strokeStyle = "#1d4a5b"
                ctx.lineWidth = 1
                ctx.stroke()
            }
            for (key in GeoData.POLYGONS) {
                if (!Object.prototype.hasOwnProperty.call(GeoData.POLYGONS, key)) continue
                rings = GeoData.POLYGONS[key]
                for (i = 0; i < rings.length; i++) {
                    pts = rings[i]
                    if (!pts || pts.length < 6) continue
                    ctx.beginPath()
                    ctx.moveTo(px(pts[0]), py(pts[1]))
                    for (j = 2; j < pts.length; j += 2) ctx.lineTo(px(pts[j]), py(pts[j + 1]))
                    ctx.closePath()
                    ctx.fillStyle = "#173a48"
                    ctx.fill()
                    ctx.strokeStyle = "#557f8c"
                    ctx.lineWidth = 1.1
                    ctx.stroke()
                }
            }

            if (originText !== "" && originRadiusMiles > 0) {
                var anchor = Model.mapPointForPlace(originText)
                if (anchor) {
                    ctx.beginPath()
                    ctx.arc(px(anchor.x), py(anchor.y),
                        Model.radiusPixels(anchor.lat, originRadiusMiles) * s, 0, Math.PI * 2)
                    ctx.strokeStyle = "#e7b75b"
                    ctx.lineWidth = 1.5
                    ctx.stroke()
                }
            }

            var active = selectedLoad || hoveredLoad
            if (active) {
                var a = Model.mapPointForPlace(active.origin)
                var b = Model.mapPointForPlace(active.dest)
                if (a && b) {
                    var ax = px(a.x), ay = py(a.y), bx = px(b.x), by = py(b.y)
                    var len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay)) || 1
                    var bend = Math.min(28, len / 4)
                    ctx.beginPath()
                    ctx.moveTo(ax, ay)
                    ctx.quadraticCurveTo((ax + bx) / 2 - (by - ay) / len * bend,
                                         (ay + by) / 2 + (bx - ax) / len * bend, bx, by)
                    ctx.strokeStyle = "#3ee08a"
                    ctx.lineWidth = 2.2
                    ctx.stroke()
                    ctx.beginPath(); ctx.arc(ax, ay, 4.4, 0, Math.PI * 2); ctx.fillStyle = "#1b7f4b"; ctx.fill()
                    ctx.beginPath(); ctx.arc(bx, by, 4.4, 0, Math.PI * 2); ctx.fillStyle = "#b23a48"; ctx.fill()
                }
            }

            if (routePoints && routePoints.length >= 2) {
                ctx.beginPath()
                ctx.moveTo(px(Number(routePoints[0][0])), py(Number(routePoints[0][1])))
                for (var rp = 1; rp < routePoints.length; rp++) {
                    var point = routePoints[rp]
                    if (!point || point.length < 2) continue
                    var rx = Number(point[0]), ry = Number(point[1])
                    if (!isFinite(rx) || !isFinite(ry)) continue
                    ctx.lineTo(px(rx), py(ry))
                }
                if (typeof ctx.setLineDash === "function")
                    ctx.setLineDash(routeFallback ? [7, 5] : [])
                ctx.strokeStyle = routeFallback ? "#ffb454" : "#3ee08a"
                ctx.lineWidth = routeFallback ? 3 : 3.5
                ctx.stroke()
                if (typeof ctx.setLineDash === "function") ctx.setLineDash([])
                var rp0 = routePoints[0], rpn = routePoints[routePoints.length - 1]
                ctx.beginPath(); ctx.arc(px(Number(rp0[0])), py(Number(rp0[1])), 4.6, 0, Math.PI * 2)
                ctx.fillStyle = "#1b7f4b"; ctx.fill()
                ctx.beginPath(); ctx.arc(px(Number(rpn[0])), py(Number(rpn[1])), 4.6, 0, Math.PI * 2)
                ctx.fillStyle = "#b23a48"; ctx.fill()
            }

            var clusters = clusterItems()
            var sid = activeSelectedId()
            for (i = 0; i < clusters.length; i++) {
                var c = clusters[i]
                var selected = sid >= 0 && c.loads.some(function(item) { return Number(item.id) === sid })
                if (c.count > 1) {
                    var r = Math.min(20, 8 + Math.log(c.count) * 3)
                    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
                    ctx.fillStyle = selected ? "#e7b75b" : "#3e8fae"; ctx.fill()
                    ctx.strokeStyle = "#d7f5ff"; ctx.lineWidth = 1.2; ctx.stroke()
                    ctx.fillStyle = "#081723"; ctx.font = "bold 10px sans-serif"
                    ctx.textAlign = "center"; ctx.textBaseline = "middle"
                    ctx.fillText(String(c.count), c.x, c.y + 0.5)
                } else {
                    ctx.beginPath(); ctx.arc(c.x, c.y, selected ? 4.8 : 3.6, 0, Math.PI * 2)
                    ctx.fillStyle = selected ? "#e7b75b" : "#4ccb86"; ctx.fill()
                }
            }
        }
        Connections {
            target: root
            function onLoadsChanged() { canvas.requestPaint() }
            function onHoveredLoadChanged() { canvas.requestPaint() }
            function onSelectedLoadChanged() { canvas.requestPaint() }
        }
    }

    MouseArea {
        id: mapMouse
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton
        preventStealing: true
        property real pressX: 0
        property real pressY: 0
        property bool dragging: false
        property bool suppressClick: false

        onPressed: function(mouse) {
            pressX = mouse.x; pressY = mouse.y; dragging = false; suppressClick = false
        }
        onPositionChanged: function(mouse) {
            if (!pressed) {
                var hover = clusterAt(mouse.x, mouse.y)
                hoveredLoad = hover && hover.count === 1 ? hover.loads[0].load : null
                return
            }
            if (zoom <= minZoom) return
            if (!dragging && (Math.abs(mouse.x - pressX) + Math.abs(mouse.y - pressY)) > 3) dragging = true
            if (dragging) {
                panBy(mouse.x - pressX, mouse.y - pressY)
                pressX = mouse.x; pressY = mouse.y
            }
        }
        onReleased: {
            if (dragging) suppressClick = true
            dragging = false
        }
        onCanceled: {
            dragging = false; suppressClick = false; hoveredLoad = null
        }
        onExited: {
            hoveredLoad = null
            dragging = false
            suppressClick = false
        }
        onEnabledChanged: if (!enabled) { dragging = false; suppressClick = false }
        onClicked: function(mouse) {
            if (suppressClick) { suppressClick = false; return }
            var c = clusterAt(mouse.x, mouse.y)
            if (c) {
                if (c.count > 1 && zoom < maxZoom - 0.01) { zoomBy(1.7, c.x, c.y); return }
                var picked = c.loads[0].load
                selectedLoad = picked
                selectedLoadId = Number(picked.id)
                loadClicked(picked)
                return
            }
            var s = mapScale()
            if (!(s > 0)) return
            var mx = (mouse.x - mapDx()) / s
            var my = (mouse.y - mapDy()) / s
            var state = Model.stateAt(mx, my)
            if (state !== "") stateClicked(state)
        }
    }

    WheelHandler {
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: function(event) {
            zoomAt(event.x, event.y, event.angleDelta.y, event.pixelDelta.y)
            event.accepted = true
        }
    }

    Row {
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.margins: 4
        spacing: 3
        FilterButton {
            text: "US"
            active: activeRegion === "US"
            onClicked: applyRegion("US")
        }
        FilterButton {
            text: "Midwest"
            active: activeRegion === "Midwest"
            onClicked: applyRegion("Midwest")
        }
    }
    Row {
        anchors.top: parent.top
        anchors.right: parent.right
        anchors.margins: 4
        spacing: 2
        Button {
            text: "−"
            onClicked: zoomBy(1.0 / zoomStep, root.width / 2, root.height / 2)
        }
        Button {
            text: zoom.toFixed(1) + "x"
            onClicked: resetZoom()
        }
        Button {
            text: "+"
            onClicked: zoomBy(zoomStep, root.width / 2, root.height / 2)
        }
    }
}
