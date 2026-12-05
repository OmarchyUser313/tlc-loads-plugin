// Deterministic screen-space origin clustering for the board map.
// Input items: {id, x, y, mapX, mapY, load}; x/y are screen pixels.
// Returns clusters sorted by input id order for stable rendering.

function finite(value) {
    return typeof value === "number" && Number.isFinite(value)
}

function clusterLoads(items, radiusPx) {
    if (!Array.isArray(items) || !finite(radiusPx) || radiusPx <= 0) return []
    const safe = []
    for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (!item || !finite(item.x) || !finite(item.y)) continue
        safe.push(item)
    }
    safe.sort((a, b) => {
        const ai = finite(a.id) ? a.id : 0
        const bi = finite(b.id) ? b.id : 0
        return ai - bi
    })
    const clusters = []
    for (let i = 0; i < safe.length; i++) {
        const item = safe[i]
        let best = null
        let bestD = radiusPx
        for (let c = 0; c < clusters.length; c++) {
            const cluster = clusters[c]
            const dx = item.x - cluster.x
            const dy = item.y - cluster.y
            const distance = Math.sqrt(dx * dx + dy * dy)
            if (distance <= bestD) {
                bestD = distance
                best = cluster
            }
        }
        if (!best) {
            best = { x: item.x, y: item.y, count: 0, loads: [] }
            clusters.push(best)
        }
        const count = best.count
        best.x = (best.x * count + item.x) / (count + 1)
        best.y = (best.y * count + item.y) / (count + 1)
        best.count = count + 1
        best.loads.push(item)
    }
    for (let c = 0; c < clusters.length; c++) {
        const cluster = clusters[c]
        let sx = 0
        let sy = 0
        let mx = 0
        let my = 0
        for (let i = 0; i < cluster.loads.length; i++) {
            sx += cluster.loads[i].x
            sy += cluster.loads[i].y
            mx += finite(cluster.loads[i].mapX) ? cluster.loads[i].mapX : 0
            my += finite(cluster.loads[i].mapY) ? cluster.loads[i].mapY : 0
        }
        cluster.x = sx / cluster.count
        cluster.y = sy / cluster.count
        cluster.mapX = mx / cluster.count
        cluster.mapY = my / cluster.count
    }
    clusters.sort((a, b) => (a.y - b.y) || (a.x - b.x))
    return clusters
}

function nearestCluster(clusters, viewX, viewY, maxDistancePx) {
    if (!Array.isArray(clusters) || !finite(viewX) || !finite(viewY)
        || !finite(maxDistancePx) || maxDistancePx <= 0) return null
    let best = null
    let bestD = maxDistancePx
    for (let i = 0; i < clusters.length; i++) {
        const c = clusters[i]
        if (!c || !finite(c.x) || !finite(c.y)) continue
        const dx = viewX - c.x
        const dy = viewY - c.y
        const d = Math.sqrt(dx * dx + dy * dy)
        if (d <= bestD) {
            bestD = d
            best = c
        }
    }
    return best
}

function selectedCluster(clusters, selectedId) {
    if (!Array.isArray(clusters)) return null
    for (let i = 0; i < clusters.length; i++) {
        const c = clusters[i]
        for (let j = 0; j < c.loads.length; j++) {
            if (c.loads[j].id === selectedId) return c
        }
    }
    return null
}
