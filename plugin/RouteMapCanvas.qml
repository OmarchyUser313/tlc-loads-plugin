import QtQuick
import "geo/geo-data.js" as GeoData

Canvas {
    id: root
    property var points: []
    property bool fallback: false
    implicitHeight: points && points.length >= 2 ? 160 : 0
    visible: points && points.length >= 2
    clip: true

    function mapScale() { return Math.min(width / 960, height / 520) }
    function hasViewport() {
        if (!(width > 0) || !(height > 0) || !isFinite(width) || !isFinite(height)) return false
        var s = mapScale()
        return isFinite(s) && s > 0
    }
    function dx() { return (width - 960 * mapScale()) / 2 }
    function dy() { return (height - 520 * mapScale()) / 2 }

    onPaint: {
        if (!hasViewport() || !GeoData.STATE_GEOM || !points || points.length < 2) return
        var ctx = getContext("2d")
        if (!ctx) return
        ctx.clearRect(0, 0, width, height)
        var s = mapScale(), ox = dx(), oy = dy()
        function px(x) { return ox + x * s }
        function py(y) { return oy + y * s }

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

        ctx.beginPath()
        ctx.moveTo(px(points[0][0]), py(points[0][1]))
        for (i = 1; i < points.length; i++) ctx.lineTo(px(points[i][0]), py(points[i][1]))
        ctx.strokeStyle = "rgba(11,61,46,0.7)"
        ctx.lineWidth = 7
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(px(points[0][0]), py(points[0][1]))
        for (i = 1; i < points.length; i++) ctx.lineTo(px(points[i][0]), py(points[i][1]))
        if (typeof ctx.setLineDash === "function") ctx.setLineDash(fallback ? [7, 5] : [])
        ctx.strokeStyle = fallback ? "#ffb454" : "#3ee08a"
        ctx.lineWidth = 3.5
        ctx.stroke()
        if (typeof ctx.setLineDash === "function") ctx.setLineDash([])
        ctx.beginPath()
        ctx.arc(px(points[0][0]), py(points[0][1]), 4.2, 0, Math.PI * 2)
        ctx.fillStyle = "#1b7f4b"
        ctx.fill()
        var last = points[points.length - 1]
        ctx.beginPath()
        ctx.arc(px(last[0]), py(last[1]), 4.2, 0, Math.PI * 2)
        ctx.fillStyle = "#b23a48"
        ctx.fill()
    }

    onWidthChanged: requestPaint()
    onHeightChanged: requestPaint()
    onPointsChanged: requestPaint()
    onFallbackChanged: requestPaint()
}
