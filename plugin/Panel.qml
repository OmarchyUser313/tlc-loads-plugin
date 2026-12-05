import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model
import "geo/geo-data.js" as GeoData

Panel {
  id: root
  moduleName: "trackwell0.dispatch"
  ipcTarget: "trackwell0.dispatch"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root
  property var report: null
  property bool loading: false
  property string fetchError: ""

  property var routeReport: null
  property bool routeLoading: false
  property string routeError: ""
  property int routeRequestSeq: 0
  property int routeForSeq: 0
  property int routeForId: -1
  property var ratesReport: null
  property bool ratesLoading: false
  property string ratesError: ""
  property string routeCacheDir: setting("cacheDir", "")

  property string query: ""
  property string equipmentFilter: "All"
  property string loadSizeFilter: "All"
  property string pickupWindowFilter: "All"
  property string maxLengthText: "53"
  property string maxWeightText: "48000"
  property string minRpmText: ""
  property string originText: ""
  property string originRadiusText: ""
  property string destText: ""
  property string destRadiusText: ""
  property bool geoReady: false
  property string todayIso: Model.nyDateString()
  property bool ratedOnly: false
  property bool savedOnly: false
  property string sortOrder: "Newest"
  property int selectedId: -1
  property var savedIds: []
  property bool savedBusy: false
  property bool showBackhauls: false
  property bool showMap: false
  property string viewMode: "Cards"
  property bool mapDetailVisible: true

  Component.onCompleted: {
    Model.setGeoData(GeoData.CITIES, GeoData.STATES, GeoData.STATE_GEOM)
    geoReady = true
    savedProc.running = true
    serverGetProc.running = true
  }

  onSelectedLoadChanged: {
    // Invalidate any in-flight reply and clear all state from the prior load
    // before deciding whether the new selection is route-eligible.
    routeRequestSeq += 1
    routeForSeq = -1  // no active request; old replies are now stale
    routeForId = selectedLoad ? Number(selectedLoad.id) : -1
    routeProc.running = false
    routeReport = null
    routeError = ""
    routeLoading = false
    if (root.routeEligible) Qt.callLater(root.requestRoute)
  }

  property bool reviewConfirmed: false
  property bool chrConfirmed: false
  property string operatorNotes: ""
  property string queueStatus: "No packet prepared. Nothing is sent or booked."
  property string queueError: ""
  property string queuePath: ""
  property bool queueBusy: false

  readonly property var posts: report && report.posts ? report.posts : []
  readonly property var counts: Model.counts(posts)
  readonly property var filterInput: {
    if (!savedOnly) return posts
    var selected = []
    for (var i = 0; i < posts.length; i++) {
      if (savedIds.indexOf(Number(posts[i].id)) >= 0) selected.push(posts[i])
    }
    return selected
  }
  readonly property var filterResult: Model.filterPostsWithStats(
    filterInput, query, equipmentFilter, ratedOnly, sortOrder, {
      loadSize: loadSizeFilter,
      pickupWindow: pickupWindowFilter,
      maxLengthFt: maxLengthText,
      maxWeightLbs: maxWeightText,
      minRpm: minRpmText,
      origin: originText,
      originRadius: originRadiusText,
      dest: destText,
      destRadius: destRadiusText,
      geoReady: geoReady,
      todayIso: todayIso
    })
  readonly property var filtered: filterResult.posts
  readonly property int blankLengthHidden: filterResult.stats.blankLengthHidden
  readonly property int blankWeightHidden: filterResult.stats.blankWeightHidden
  readonly property int openCount: posts.length
  readonly property bool offline: !!(report && report.offline)
  readonly property string escrowCopy: report && report.escrowCopy
    ? String(report.escrowCopy)
    : "BTC escrow is not live on this board."
  readonly property int savedCount: savedIds.length

  readonly property bool routeEligible: !!selectedLoad
    && (selectedLoad.equip === "Box Truck" || selectedLoad.equip === "Power Only")
  readonly property var routePoints: {
    if (routeReport) {
      var pts = Model.finitePoints(routeReport.pointsXY)
      if (pts.length >= 2) return pts
      var a = Model.mapPointForPlace(routeReport.origin || "")
      var b = Model.mapPointForPlace(routeReport.dest || "")
      if (a && b) return [[a.x, a.y], [b.x, b.y]]
    }
    if (routeEligible && selectedLoad) {
      var sa = Model.mapPointForPlace(selectedLoad.origin || "")
      var sb = Model.mapPointForPlace(selectedLoad.dest || "")
      if (sa && sb) return [[sa.x, sa.y], [sb.x, sb.y]]
    }
    return []
  }
  readonly property bool routeFallback: !!(routeReport && routeReport.mode === "fallback_estimate")

  function resetFilters() {
    query = ""
    equipmentFilter = "All"
    loadSizeFilter = "All"
    pickupWindowFilter = "All"
    maxLengthText = "53"
    maxWeightText = "48000"
    minRpmText = ""
    originText = ""
    originRadiusText = ""
    destText = ""
    destRadiusText = ""
    ratedOnly = false
    savedOnly = false
    sortOrder = "Newest"
    todayIso = Model.nyDateString()
  }

  readonly property var selectedLoad: {
    for (var i = 0; i < posts.length; i++) {
      if (Number(posts[i].id) === Number(selectedId)) return posts[i]
    }
    return null
  }
  readonly property var selectedBackhauls: selectedLoad
    ? Model.backhauls(selectedLoad, posts) : []
  readonly property string approverText: selectedLoad
    ? Model.approverLabel(selectedLoad, chrConfirmed)
    : "Select a load to review its approval route"
  readonly property string chrText: selectedLoad
    ? (Model.chrDetected(selectedLoad)
      ? "C.H. Robinson indicator detected in: "
        + Model.chrMatches(selectedLoad).join(", ")
      : "No C.H. Robinson indicator found in the inspected fields")
    : ""

  readonly property string queueHelper: String(Qt.resolvedUrl("bin/tlc-queue"))
    .replace(/^file:\/\//, "")
  readonly property string savedHelper: String(Qt.resolvedUrl("bin/tlc-saved"))
    .replace(/^file:\/\//, "")
  readonly property string routeHelper: String(Qt.resolvedUrl("bin/tlc-route"))
    .replace(/^file:\/\//, "")
  readonly property string ratesHelper: String(Qt.resolvedUrl("bin/tlc-rates"))
    .replace(/^file:\/\//, "")
  readonly property string serverHelper: String(Qt.resolvedUrl("bin/tlc-server"))
    .replace(/^file:\/\//, "")
  property string serverUrl: ""
  property string serverMessage: ""
  readonly property string queueDir: setting("queueDir", "")

  onSelectedIdChanged: {
    showBackhauls = false
    routeReport = null
    routeError = ""
    ratesReport = null
    ratesError = ""
  }

  function open() {
    root.controller.show()
    if (hostWidget && hostWidget.refresh) hostWidget.refresh()
  }

  function openFromHotkey() {
    root.open()
  }

  function close() {
    root.controller.hide()
  }

  function toggle() {
    root.opened ? root.close() : root.open()
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  function closeForPopoutSwitch() {
    root.popoutSwitchClosing = true
    root.close()
    Qt.callLater(function() { root.popoutSwitchClosing = false })
  }

  function applySaved(raw) {
    var value = String(raw || "").trim()
    if (!value) return
    try {
      var parsed = JSON.parse(value)
      if (!parsed || parsed.ok !== true || !Array.isArray(parsed.ids)) return
      root.savedIds = parsed.ids.map(function(id) { return Number(id) })
        .filter(function(id) { return Number.isInteger(id) && id > 0 })
    } catch (e) {
      // Keep the last known local set; a helper failure must not clear saves.
    }
  }

  function toggleSaved(id) {
    if (!id || root.savedBusy) return
    savedProc.command = [root.savedHelper, "toggle", "--id", String(Number(id))]
    root.savedBusy = true
    savedProc.running = true
    serverGetProc.running = true
  }

  function copySummary() {
    if (!root.selectedLoad) return
    copyProc.payload = Model.shareText(root.selectedLoad)
    copyProc.stdinEnabled = true
    copyProc.running = true
  }

  function requestRoute() {
    if (!root.selectedLoad) return
    if (root.routeLoading && root.routeForId === Number(root.selectedId)) return
    if (root.routeLoading) routeProc.running = false
    var load = root.selectedLoad
    var args = [root.routeHelper, "--origin", String(load.origin || ""),
      "--dest", String(load.dest || ""), "--equipment", String(load.equip || "")]
    if (root.routeCacheDir !== "") args = args.concat(["--cache-dir", root.routeCacheDir])
    root.routeRequestSeq += 1
    root.routeForSeq = root.routeRequestSeq
    root.routeForId = Number(root.selectedId)
    routeProc.command = args
    root.routeReport = null
    root.routeError = ""
    root.routeLoading = true
    routeProc.running = true
  }

  function applyRoute(raw) {
    if (root.routeForId !== Number(root.selectedId)
        || root.routeForSeq !== root.routeRequestSeq) return
    var text = String(raw || "").trim()
    if (!text) return
    try {
      var parsed = JSON.parse(text)
      if (parsed && parsed.ok === true) {
        root.routeReport = parsed
        root.routeError = ""
      } else {
        root.routeError = parsed && parsed.error ? String(parsed.error) : "Route estimate unavailable."
      }
    } catch (e) {
      root.routeError = "Route helper returned invalid JSON."
    }
  }

  function requestRates() {
    if (!root.selectedLoad || root.ratesLoading) return
    var load = root.selectedLoad
    var args = [root.ratesHelper, "--origin", String(load.origin || ""),
      "--dest", String(load.dest || ""), "--equipment", String(load.equip || "")]
    if (root.routeCacheDir !== "") args = args.concat(["--cache-dir", root.routeCacheDir])
    ratesProc.command = args
    root.ratesReport = null
    root.ratesError = ""
    root.ratesLoading = true
    ratesProc.running = true
  }

  function applyRates(raw) {
    var text = String(raw || "").trim()
    if (!text) return
    try {
      var parsed = JSON.parse(text)
      if (parsed && parsed.ok === true) {
        root.ratesReport = parsed
        root.ratesError = ""
      } else {
        root.ratesError = parsed && parsed.error ? String(parsed.error) : "Observed rates unavailable."
      }
    } catch (e) {
      root.ratesError = "Rates helper returned invalid JSON."
    }
  }

  function openSafer() {
    if (!root.selectedLoad) return
    var url = Model.saferUrl(root.selectedLoad)
    if (Model.saferAllowed(url)) Qt.openUrlExternally(url)
  }

  function openFactoring() {
    var url = Model.factoring(root.report ? root.report.factoringUrl : "")
    if (url !== "") Qt.openUrlExternally(url)
  }

  function openOsm() {
    Qt.openUrlExternally("https://www.openstreetmap.org/copyright")
  }

  onReportChanged: {
    var stillThere = false
    for (var i = 0; i < posts.length; i++) {
      if (Number(posts[i].id) === Number(selectedId)) stillThere = true
    }
    if (!stillThere) selectedId = posts.length > 0 ? Number(posts[0].id) : -1
  }

  function preparePacket(action) {
    queueError = ""
    queuePath = ""
    queueStatus = ""
    if (!selectedLoad) {
      queueError = "Select a load first."
      return
    }
    if (!reviewConfirmed) {
      queueError = "Check the review confirmation before preparing a packet."
      return
    }
    var request = {
      action: action,
      load: selectedLoad,
      operatorChrConfirmed: chrConfirmed === true,
      operatorReviewConfirmed: true,
      operatorNotes: operatorNotes
    }
    var args = [queueHelper]
    if (queueDir !== "") args = args.concat(["--queue-dir", queueDir])
    args = args.concat(["--json", JSON.stringify(request)])
    queueProc.command = args
    queueBusy = true
    queueProc.running = true
  }

  function applyQueue(raw) {
    var text = String(raw || "").trim()
    if (!text) return
    try {
      var parsed = JSON.parse(text)
      if (!parsed || parsed.ok !== true) {
        queueError = parsed && parsed.error ? String(parsed.error) : "Queue write failed."
        return
      }
      queuePath = parsed.path ? String(parsed.path) : ""
      var packet = parsed.packet || {}
      queueStatus = "Local review packet ready · " + String(packet.status || "ready_for_review")
        + " · " + String(packet.requiredApprover === "nicholas"
          ? "Pending specialist approval — C.H. Robinson load"
          : "Pending dispatch-desk approval")
        + ". Nothing was sent or booked."
      queueError = ""
    } catch (e) {
      queueError = "Queue helper returned invalid JSON."
    }
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    centerOnBar: false
    focusTarget: panel.loadedContent
    contentWidth: panel.fittedContentWidth(Style.space(760))
    contentHeight: panel.fittedContentHeight(660)

    content: Item {
      id: contentRoot
      clip: true
      implicitHeight: 660
      width: panel.contentWidth - panel.padding * 2
      height: panel.contentHeight - panel.padding * 2

      Flickable {
        id: mainFlick
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: mainColumn.implicitHeight
        boundsBehavior: Flickable.StopAtBounds

        Column {
          id: mainColumn
          width: mainFlick.width
          spacing: Style.space(10)

        // Header
        Row {
          width: parent.width
          height: 34
          spacing: Style.space(12)

          Text {
            textFormat: Text.PlainText
            text: "TLC Loads"
            color: Commons.Color.foreground
            font.family: Style.font.family
            font.pixelSize: Style.font.title
            font.bold: true
          }
          Text {
            textFormat: Text.PlainText
            text: root.loading ? "loading…" : (root.openCount + " open")
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.body
            anchors.verticalCenter: parent.verticalCenter
          }
          Text {
            textFormat: Text.PlainText
            visible: root.offline
            text: "saved copy"
            color: Commons.Color.warning
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          Item { width: Math.max(0, parent.width - 350); height: 1 }
          Button {
            text: "Refresh"
            bordered: true
            focusable: true
            onClicked: if (root.hostWidget && root.hostWidget.refresh) root.hostWidget.refresh()
          }
          Button {
            text: "Close"
            bordered: true
            focusable: true
            onClicked: root.close()
          }
        }

        Text {
          textFormat: Text.PlainText
          visible: root.fetchError !== ""
          text: root.fetchError
          color: Commons.Color.urgent
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          width: parent.width
        }

        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: "Server"
          color: Commons.Color.foreground
          font.family: Style.font.family
          font.pixelSize: Style.font.body
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: "Use a compatible HTTPS TLC Loads server. The default is the official service. Data and requests go to the server you choose."
          color: Commons.Color.muted
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: "Server URL"
          color: Commons.Color.muted
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
        }
        TextField {
          id: serverField
          width: parent.width
          placeholderText: "https://tlcloads.com"
          text: root.serverUrl
          onTextChanged: root.serverUrl = text
        }
        Row {
          width: parent.width
          spacing: Style.space(6)
          Button {
            text: "Save"
            bordered: true
            onClicked: {
              root.serverMessage = ""
              serverSetProc.command = [root.serverHelper, "set", serverField.text]
              serverSetProc.running = true
            }
          }
          Button {
            text: "Reset to default"
            bordered: true
            onClicked: {
              root.serverMessage = ""
              serverSetProc.command = [root.serverHelper, "reset"]
              serverSetProc.running = true
            }
          }
          Button {
            text: "Test connection"
            bordered: true
            onClicked: {
              root.serverMessage = "Testing connection…"
              serverTestProc.running = true
            }
          }
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          visible: root.serverUrl !== ""
          text: "Active: " + root.serverUrl
          color: Commons.Color.muted
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          visible: root.serverMessage !== ""
          text: root.serverMessage
          color: Commons.Color.muted
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }

        // Search and filters
        TextField {
          id: searchField
          width: parent.width
          placeholderText: "Search lane, equipment, company, commodity, status, or load ID"
          text: root.query
          onTextChanged: root.query = text
        }

        Row {
          width: parent.width
          height: 30
          spacing: Style.space(6)

          FilterButton {
            text: "All (" + root.counts.all + ")"
            active: root.equipmentFilter === "All"
            onClicked: root.equipmentFilter = "All"
          }
          FilterButton {
            text: "Power Only (" + root.counts.powerOnly + ")"
            active: root.equipmentFilter === "Power Only"
            onClicked: root.equipmentFilter = "Power Only"
          }
          FilterButton {
            text: "Box Truck (" + root.counts.boxTruck + ")"
            active: root.equipmentFilter === "Box Truck"
            onClicked: root.equipmentFilter = "Box Truck"
          }
          FilterButton {
            text: "Rated Only (" + root.counts.rated + ")"
            active: root.ratedOnly
            onClicked: root.ratedOnly = !root.ratedOnly
          }
          FilterButton {
            text: "Saved (" + root.savedCount + ")"
            active: root.savedOnly
            onClicked: root.savedOnly = !root.savedOnly
          }
        }

        Row {
          width: parent.width
          height: 28
          spacing: Style.space(6)

          FilterButton {
            text: "Dry Van (" + root.counts.dryVan + ")"
            active: root.equipmentFilter === "Dry Van"
            onClicked: root.equipmentFilter = "Dry Van"
          }
          FilterButton {
            text: "Reefer (" + root.counts.reefer + ")"
            active: root.equipmentFilter === "Reefer"
            onClicked: root.equipmentFilter = "Reefer"
          }
          FilterButton {
            text: "Flatbed (" + root.counts.flatbed + ")"
            active: root.equipmentFilter === "Flatbed"
            onClicked: root.equipmentFilter = "Flatbed"
          }
          FilterButton {
            text: "Hotshot (" + root.counts.hotshot + ")"
            active: root.equipmentFilter === "Hotshot"
            onClicked: root.equipmentFilter = "Hotshot"
          }
          Item { width: 10; height: 1 }
          Text {
            textFormat: Text.PlainText
            text: "Size"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          FilterButton {
            text: "All"
            active: root.loadSizeFilter === "All"
            onClicked: root.loadSizeFilter = "All"
          }
          FilterButton {
            text: "TL"
            active: root.loadSizeFilter === "TL"
            onClicked: root.loadSizeFilter = "TL"
          }
          FilterButton {
            text: "LTL"
            active: root.loadSizeFilter === "LTL"
            onClicked: root.loadSizeFilter = "LTL"
          }
        }

        Row {
          width: parent.width
          height: 28
          spacing: Style.space(6)

          Text {
            textFormat: Text.PlainText
            text: "Pickup"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          FilterButton {
            text: "All"
            active: root.pickupWindowFilter === "All"
            onClicked: root.pickupWindowFilter = "All"
          }
          FilterButton {
            text: "Today"
            active: root.pickupWindowFilter === "Today"
            onClicked: root.pickupWindowFilter = "Today"
          }
          FilterButton {
            text: "Tomorrow"
            active: root.pickupWindowFilter === "Tomorrow"
            onClicked: root.pickupWindowFilter = "Tomorrow"
          }
          FilterButton {
            text: "Next 3 Days"
            active: root.pickupWindowFilter === "Next 3 Days"
            onClicked: root.pickupWindowFilter = "Next 3 Days"
          }
          Item { width: Math.max(0, parent.width - 760); height: 1 }
          Button {
            text: "Reset filters"
            bordered: true
            focusable: true
            onClicked: root.resetFilters()
          }
        }

        Row {
          width: parent.width
          height: 28
          spacing: Style.space(6)

          Text {
            textFormat: Text.PlainText
            text: "From"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          TextField {
            width: 104
            placeholderText: "City, ST"
            text: root.originText
            onTextChanged: root.originText = text
          }
          TextField {
            width: 46
            placeholderText: "mi"
            text: root.originRadiusText
            onTextChanged: root.originRadiusText = text
          }
          Text {
            textFormat: Text.PlainText
            text: "To"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          TextField {
            width: 104
            placeholderText: "City, ST"
            text: root.destText
            onTextChanged: root.destText = text
          }
          TextField {
            width: 46
            placeholderText: "mi"
            text: root.destRadiusText
            onTextChanged: root.destRadiusText = text
          }
        }

        Row {
          width: parent.width
          height: 28
          spacing: Style.space(6)
          Text {
            textFormat: Text.PlainText
            text: "Max ft"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          TextField {
            width: 58
            text: root.maxLengthText
            onTextChanged: root.maxLengthText = text
          }
          Text {
            textFormat: Text.PlainText
            text: "Max lb"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          TextField {
            width: 74
            text: root.maxWeightText
            onTextChanged: root.maxWeightText = text
          }
          Text {
            textFormat: Text.PlainText
            text: "Min $/mi"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          TextField {
            width: 58
            text: root.minRpmText
            onTextChanged: root.minRpmText = text
          }
          Text {
            textFormat: Text.PlainText
            visible: root.blankLengthHidden > 0 || root.blankWeightHidden > 0
            text: {
              var parts = []
              if (root.blankLengthHidden > 0)
                parts.push(root.blankLengthHidden + " hidden: unreadable truck length")
              if (root.blankWeightHidden > 0)
                parts.push(root.blankWeightHidden + " hidden: unreadable weight")
              return parts.join(" · ")
            }
            color: Commons.Color.warning
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          Item { width: Math.max(0, parent.width - 900); height: 1 }
          Text {
            textFormat: Text.PlainText
            text: "Sort"
            color: Commons.Color.muted
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            anchors.verticalCenter: parent.verticalCenter
          }
          Dropdown {
            width: 150
            showLabel: false
            value: root.sortOrder
            options: [
              { value: "Newest", label: "Newest" },
              { value: "Highest Rate", label: "Highest Rate" },
              { value: "Best $/mi", label: "Best $/mi" },
              { value: "Pickup Soonest", label: "Pickup Soonest" },
              { value: "Shortest Haul", label: "Shortest Haul" },
              { value: "Shortest Deadhead", label: "Shortest Deadhead" }
            ]
            onChanged: function(value) { root.sortOrder = value }
          }
        }

        Row {
          width: parent.width
          spacing: Style.space(4)
          FilterButton {
            text: "Table"
            active: root.viewMode === "Table"
            onClicked: root.viewMode = "Table"
          }
          FilterButton {
            text: "Cards"
            active: root.viewMode === "Cards"
            onClicked: root.viewMode = "Cards"
          }
          FilterButton {
            text: "Map"
            active: root.viewMode === "Map"
            onClicked: root.viewMode = "Map"
          }
        }

        // Board + detail
        Row {
          width: parent.width
          height: root.viewMode === "Map" ? 30 : root.showMap ? 230 : 30
          spacing: Style.space(6)
          Text {
            textFormat: Text.PlainText
            text: "Schematic load map"
            color: Commons.Color.foreground
            font.family: Style.font.family
            font.pixelSize: Style.font.body
            font.bold: true
            anchors.verticalCenter: parent.verticalCenter
          }
          Item { width: Math.max(0, parent.width - 260); height: 1 }
          Button {
            text: root.viewMode === "Map" ? "Map view"
                  : (root.showMap ? "Hide map" : "Show map")
            bordered: true
            enabled: root.viewMode !== "Map"
            onClicked: root.showMap = !root.showMap
          }
        }

        MapCanvas {
          id: boardMap
          width: parent.width
          height: root.viewMode === "Map" ? 340 : root.showMap ? 200 : 0
          visible: root.viewMode === "Map" || root.showMap
          loads: root.filtered
          selectedLoad: root.selectedLoad
          selectedLoadId: Number(root.selectedId)
          originText: root.originText
          originRadiusMiles: Number(root.originRadiusText) || 0
          routePoints: root.routePoints
          routeFallback: root.routeFallback
          onLoadClicked: function(load) {
            root.selectedId = Number(load.id)
            root.mapDetailVisible = true
          }
          onStateClicked: function(state) {
            root.originText = state
            root.originRadiusText = ""
          }
        }

        Rectangle {
          width: parent.width
          height: visible ? 92 : 0
          visible: root.viewMode === "Map" && root.mapDetailVisible && !!root.selectedLoad
          color: Commons.Color.popups.background
          radius: Style.cornerRadius
          border.color: Commons.Color.popups.border
          border.width: 1
          Column {
            anchors.fill: parent
            anchors.margins: 8
            spacing: 3
            Text {
              textFormat: Text.PlainText
              text: root.selectedLoad
                ? String(root.selectedLoad.origin || "") + " → " + String(root.selectedLoad.dest || "") : ""
              color: Commons.Color.foreground
              font.family: Style.font.family
              font.pixelSize: Style.font.body
              font.bold: true
            }
            Text {
              textFormat: Text.PlainText
              text: root.selectedLoad
                ? (String(root.selectedLoad.company || "") + " · " + Model.rateText(root.selectedLoad)
                  + (root.selectedLoad.miles ? " · " + String(root.selectedLoad.miles) + " mi" : "")) : ""
              color: Commons.Color.muted
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }
            Row {
              spacing: Style.space(6)
              Button {
                text: "Open full load details"
                bordered: true
                onClicked: {
                  root.mapDetailVisible = false
                  root.selectedId = Number(root.selectedLoad.id)
                }
              }
              Button {
                text: "Close map card"
                bordered: true
                onClicked: root.mapDetailVisible = false
              }
            }
          }
        }

        Row {
          width: parent.width
          height: 356
          spacing: Style.space(12)

          Rectangle {
            width: root.viewMode === "Table" ? 420 : 302
            height: parent.height
            color: Commons.Color.popups.background
            radius: Style.cornerRadius
            border.color: Commons.Color.popups.border
            border.width: 1

            Row {
              visible: root.viewMode === "Table"
              width: parent.width
              height: 22
              anchors.top: parent.top
              anchors.left: parent.left
              anchors.leftMargin: 6
              anchors.rightMargin: 6
              spacing: 4
              Text { width: parent.width * 0.27; text: "Lane"; color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: Style.font.caption }
              Text { width: parent.width * 0.18; text: "Equip"; color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: Style.font.caption }
              Text { width: parent.width * 0.22; text: "Pickup"; color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: Style.font.caption }
              Text { width: parent.width * 0.18; text: "Rate"; color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: Style.font.caption }
              Text { width: parent.width * 0.14; text: "Miles"; color: Commons.Color.muted; font.family: Style.font.family; font.pixelSize: Style.font.caption }
            }

            ListView {
              id: loadList
              anchors.fill: parent
              anchors.topMargin: root.viewMode === "Table" ? 24 : 0
              anchors.margins: 4
              clip: true
              model: root.filtered
              spacing: 2

              delegate: Rectangle {
                width: loadList.width
                height: root.viewMode === "Table" ? 40 : 52
                radius: Style.cornerRadius
                color: Number(modelData.id) === Number(root.selectedId)
                  ? Style.selectedStateColor(Commons.Color.foreground, Commons.Color.accent)
                  : "transparent"

                Row {
                  visible: root.viewMode === "Table"
                  anchors.fill: parent
                  anchors.leftMargin: 6
                  anchors.rightMargin: 6
                  spacing: 4
                  Text {
                    width: parent.width * 0.27
                    text: String(modelData.origin || "") + " → " + String(modelData.dest || "")
                    elide: Text.ElideRight
                    color: Commons.Color.foreground
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                    font.bold: true
                  }
                  Text {
                    width: parent.width * 0.18
                    text: String(modelData.equip || "—")
                    elide: Text.ElideRight
                    color: Commons.Color.muted
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                  Text {
                    width: parent.width * 0.22
                    text: String(modelData.pickup || "—")
                    elide: Text.ElideRight
                    color: Commons.Color.muted
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                  Text {
                    width: parent.width * 0.18
                    text: Model.rateText(modelData)
                    elide: Text.ElideRight
                    color: Commons.Color.accent
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                  Text {
                    width: parent.width * 0.14
                    text: modelData.miles ? String(modelData.miles) + " mi" : "—"
                    color: Commons.Color.muted
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                }

                Column {
                  anchors.fill: parent
                  visible: root.viewMode !== "Table"
                  anchors.leftMargin: 8
                  anchors.rightMargin: 8
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: 2

                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    elide: Text.ElideRight
                    text: String(modelData.origin || "") + " → " + String(modelData.dest || "")
                    color: Commons.Color.foreground
                    font.family: Style.font.family
                    font.pixelSize: Style.font.body
                    font.bold: true
                  }
                  Row {
                    width: parent.width
                    Text {
                      textFormat: Text.PlainText
                      text: String(modelData.equip || "")
                      color: Commons.Color.muted
                      font.family: Style.font.family
                      font.pixelSize: Style.font.caption
                    }
                    Item { width: 8; height: 1 }
                    Text {
                      textFormat: Text.PlainText
                      text: Model.rateText(modelData)
                      color: Commons.Color.accent
                      font.family: Style.font.family
                      font.pixelSize: Style.font.caption
                    }
                  }
                }

                MouseArea {
                  anchors.fill: parent
                  onClicked: {
                    root.selectedId = Number(modelData.id)
                    if (root.viewMode === "Map") root.mapDetailVisible = true
                    root.reviewConfirmed = false
                    root.chrConfirmed = false
                    root.queueError = ""
                    root.queueStatus = "No packet prepared. Nothing is sent or booked."
                    root.queuePath = ""
                  }
                }
              }
            }

            Text {
              anchors.centerIn: parent
              visible: root.filtered.length === 0
              textFormat: Text.PlainText
              text: root.loading ? "Loading…" : "No matching loads"
              color: Commons.Color.muted
              font.family: Style.font.family
              font.pixelSize: Style.font.body
            }
          }

          Flickable {
            width: parent.width - (root.viewMode === "Table" ? 432 : 314)
            height: parent.height
            clip: true
            contentWidth: width
            contentHeight: detailColumn.implicitHeight
            boundsBehavior: Flickable.StopAtBounds

            Column {
              id: detailColumn
              width: parent.width
              spacing: Style.space(6)

              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.selectedLoad
                  ? String(root.selectedLoad.origin || "") + " → " + String(root.selectedLoad.dest || "")
                  : "Select a load"
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.title
                font.bold: true
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.selectedLoad
                  ? (String(root.selectedLoad.equip || "") + " · "
                    + String(root.selectedLoad.pickup || "Pickup not shown") + " · "
                    + Model.rateText(root.selectedLoad))
                  : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.body
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.selectedLoad
                  ? ("Posted by " + String(root.selectedLoad.company || "not shown")
                    + (root.selectedLoad.miles ? " · " + String(root.selectedLoad.miles) + " mi" : "")
                    + (root.selectedLoad.weight ? " · " + String(root.selectedLoad.weight) + " lb" : ""))
                  : ""
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.selectedLoad ? String(root.selectedLoad.notes || "No notes") : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: "Truck-route estimate"
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.routeLoading
                text: "Loading route estimate…"
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Button {
                text: "Retry route"
                bordered: true
                focusable: true
                visible: root.routeError !== ""
                onClicked: root.requestRoute()
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.routeError !== ""
                text: root.routeError
                color: Commons.Color.urgent
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true)
                text: root.routeReport && root.routeReport.hasMiles === true
                  ? (Number(root.routeReport.miles).toFixed(1) + " mi"
                    + (root.routeReport.driveMinutes !== null
                      && root.routeReport.driveMinutes !== undefined
                      ? " · " + String(root.routeReport.driveMinutes) + " min" : ""))
                  : ""
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.title
                font.bold: true
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true)
                text: root.routeReport
                  ? (root.routeReport.mode === "fallback_estimate"
                    ? "Fallback estimate — not a routed truck distance."
                    : (root.routeReport.mode === "cache" ? "Cached route"
                      : (root.routeReport.mode === "valhalla" ? "Valhalla route"
                        : "Route estimate")))
                  : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true
                  && root.routeReport.truckProfile
                  && root.routeReport.truckProfile.description)
                text: root.routeReport && root.routeReport.truckProfile
                  && root.routeReport.truckProfile.description
                  ? "Truck profile: " + String(root.routeReport.truckProfile.description) : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasTolls === true)
                text: root.routeReport && Model.tollLines(root.routeReport).length > 0
                  ? String(Model.tollLines(root.routeReport)[0]) : ""
                color: Commons.Color.warning
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                font.bold: true
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasTolls === true)
                text: root.routeReport && Model.tollLines(root.routeReport).length > 1
                  ? String(Model.tollLines(root.routeReport)[1]) : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true
                  && (root.routeReport.originApprox === true
                    || root.routeReport.destApprox === true))
                text: root.routeReport
                  ? ("State-center estimate: "
                    + (root.routeReport.originApprox ? "origin" : "destination")
                    + " is not in the local city index.") : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true
                  && root.routeReport.osmExtractDate)
                text: root.routeReport && root.routeReport.osmExtractDate
                  ? "Map data extract: " + String(root.routeReport.osmExtractDate) : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              RouteMapCanvas {
                width: parent.width
                points: root.routePoints
                fallback: root.routeFallback
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true
                  && Model.finitePoints(root.routeReport.pointsXY).length < 2)
                text: "Route map unavailable"
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.routeReport && root.routeReport.hasMiles === true)
                text: root.routeReport
                  ? String(root.routeReport.attribution
                    || "Route data © OpenStreetMap contributors (ODbL)") : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Button {
                text: "OpenStreetMap copyright"
                bordered: true
                focusable: true
                visible: !!(root.routeReport && root.routeReport.hasMiles === true)
                onClicked: root.openOsm()
              }

              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: "Rate Check"
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }
              Button {
                text: root.ratesLoading ? "Loading observed rates…" : "Check observed rates"
                bordered: true
                focusable: true
                enabled: !!root.selectedLoad && !root.ratesLoading
                onClicked: root.requestRates()
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.ratesError !== ""
                text: root.ratesError
                color: Commons.Color.urgent
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.ratesReport && root.ratesReport.ok === true)
                text: root.ratesReport && root.ratesReport.ok === true
                  ? (root.ratesReport.sufficient
                    ? ("Observed n=" + String(root.ratesReport.n)
                      + " · median " + Number(root.ratesReport.median).toFixed(0)
                      + " · range " + Number(root.ratesReport.min).toFixed(0)
                      + "–" + Number(root.ratesReport.max).toFixed(0))
                    : String(root.ratesReport.message
                      || "Not enough observed rates on this lane yet (n below 5)."))
                  : ""
                color: Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!(root.ratesReport && root.ratesReport.ok === true
                  && root.ratesReport.disclaimer)
                text: root.ratesReport && root.ratesReport.disclaimer
                  ? String(root.ratesReport.disclaimer) : ""
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }

              Row {
                width: parent.width
                spacing: Style.space(6)
                Rectangle {
                  visible: !!(root.selectedLoad && root.selectedLoad.net30)
                  width: net30Label.implicitWidth + 10
                  height: net30Label.implicitHeight + 4
                  radius: 4
                  color: Commons.Color.popups.background
                  border.color: Commons.Color.popups.border
                  Text {
                    id: net30Label
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: "Net-30 USD"
                    color: Commons.Color.muted
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                }
                Rectangle {
                  visible: !!(root.selectedLoad && root.selectedLoad.boosted)
                  width: boostedLabel.implicitWidth + 10
                  height: boostedLabel.implicitHeight + 4
                  radius: 4
                  color: Commons.Color.popups.background
                  border.color: Commons.Color.popups.border
                  Text {
                    id: boostedLabel
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: "Boosted"
                    color: Commons.Color.muted
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                }
              }

              Button {
                text: "Payout option · Calo Capital factoring"
                bordered: true
                focusable: true
                visible: !!(root.selectedLoad && root.selectedLoad.net30
                  && root.report && Model.factoring(root.report.factoringUrl) !== "")
                onClicked: root.openFactoring()
              }
              Button {
                text: "Check SAFER / FMCSA"
                bordered: true
                focusable: true
                visible: !!root.selectedLoad
                onClicked: root.openSafer()
              }

              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!root.selectedLoad
                text: "Posted contact phone: "
                  + String(root.selectedLoad && root.selectedLoad.brokerPhone || "not shown")
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!root.selectedLoad
                text: "Posted contact email: "
                  + String(root.selectedLoad && root.selectedLoad.brokerEmail || "not shown")
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!root.selectedLoad && !!root.selectedLoad.commodity
                text: "Commodity: " + String(root.selectedLoad && root.selectedLoad.commodity || "")
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: !!root.selectedLoad
                  && (!!(root.selectedLoad && root.selectedLoad.terms)
                    || !!(root.selectedLoad && root.selectedLoad.net30))
                text: "Terms: " + String(root.selectedLoad && root.selectedLoad.terms
                  || (root.selectedLoad && root.selectedLoad.net30 ? "net30" : ""))
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }

              Row {
                width: parent.width
                spacing: Style.space(8)
                Button {
                  text: root.selectedLoad
                    && root.savedIds.indexOf(Number(root.selectedLoad.id)) >= 0
                    ? "★ Saved" : "☆ Save"
                  bordered: true
                  focusable: true
                  enabled: !!root.selectedLoad && !root.savedBusy
                  onClicked: root.toggleSaved(root.selectedLoad.id)
                }
                Button {
                  text: "Copy summary"
                  bordered: true
                  focusable: true
                  enabled: !!root.selectedLoad
                  onClicked: root.copySummary()
                }
              }

              Button {
                width: parent.width
                text: "Find Backhauls (" + root.selectedBackhauls.length + ")"
                bordered: true
                focusable: true
                enabled: !!root.selectedLoad
                onClicked: root.showBackhauls = !root.showBackhauls
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.showBackhauls
                text: "Backhauls use board data only; matching is a local estimate."
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Repeater {
                model: root.showBackhauls ? root.selectedBackhauls : []
                delegate: Rectangle {
                  width: parent ? parent.width : 0
                  height: 52
                  radius: Style.cornerRadius
                  color: Commons.Color.popups.background
                  border.color: Commons.Color.popups.border
                  border.width: 1

                  Column {
                    anchors.fill: parent
                    anchors.margins: 6
                    spacing: 2
                    Text {
                      textFormat: Text.PlainText
                      width: parent.width
                      elide: Text.ElideRight
                      text: String(modelData.load.origin || "") + " → "
                        + String(modelData.load.dest || "")
                      color: Commons.Color.foreground
                      font.family: Style.font.family
                      font.pixelSize: Style.font.caption
                      font.bold: true
                    }
                    Text {
                      textFormat: Text.PlainText
                      width: parent.width
                      elide: Text.ElideRight
                      text: [
                        Model.rateText(modelData.load),
                        modelData.load.pickup ? "Pickup " + String(modelData.load.pickup) : "",
                        modelData.distanceMiles !== null ? String(modelData.distanceMiles) + " mi" : "",
                        modelData.fallback ? "same-state fallback" : ""
                      ].filter(Boolean).join("  ·  ")
                      color: Commons.Color.muted
                      font.family: Style.font.family
                      font.pixelSize: Style.font.caption
                    }
                  }
                  MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.selectedId = Number(modelData.load.id)
                  }
                }
              }

              Rectangle {
                width: parent.width
                height: 1
                color: Commons.Color.popups.border
              }

              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.chrText
                color: root.selectedLoad && Model.chrDetected(root.selectedLoad)
                  ? Commons.Color.warning : Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                text: root.approverText
                color: root.selectedLoad && Model.approver(root.selectedLoad, root.chrConfirmed) === "nicholas"
                  ? Commons.Color.urgent : Commons.Color.foreground
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
                wrapMode: Text.WordWrap
              }

              Row {
                width: parent.width
                height: 24
                spacing: Style.space(6)
                ToggleSwitch {
                  checked: root.reviewConfirmed
                  onToggled: root.reviewConfirmed = !root.reviewConfirmed
                }
                Text {
                  textFormat: Text.PlainText
                  text: "I reviewed this packet; nothing is sent or booked."
                  color: Commons.Color.foreground
                  font.family: Style.font.family
                  font.pixelSize: Style.font.caption
                  anchors.verticalCenter: parent.verticalCenter
                }
              }
              Row {
                width: parent.width
                height: 24
                spacing: Style.space(6)
                ToggleSwitch {
                  checked: root.chrConfirmed
                  onToggled: root.chrConfirmed = !root.chrConfirmed
                }
                Text {
                  textFormat: Text.PlainText
                  text: "I manually confirm C.H. Robinson status (optional)."
                  color: Commons.Color.foreground
                  font.family: Style.font.family
                  font.pixelSize: Style.font.caption
                  anchors.verticalCenter: parent.verticalCenter
                }
              }
              TextField {
                width: parent.width
                placeholderText: "Operator notes for the review packet"
                text: root.operatorNotes
                onTextChanged: root.operatorNotes = text
              }
              Row {
                width: parent.width
                spacing: Style.space(8)
                Button {
                  text: "Dispatch Initiate"
                  bordered: true
                  focusable: true
                  enabled: !!root.selectedLoad && root.reviewConfirmed && !root.queueBusy
                  onClicked: root.preparePacket("dispatch_initiate")
                }
                Button {
                  text: "Book Load"
                  bordered: true
                  focusable: true
                  enabled: !!root.selectedLoad && root.reviewConfirmed && !root.queueBusy
                  onClicked: root.preparePacket("book_load")
                }
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.queueError !== ""
                text: root.queueError
                color: Commons.Color.urgent
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                visible: root.queueStatus !== ""
                text: root.queueStatus + (root.queuePath !== "" ? " · " + root.queuePath : "")
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
            }
          }
        }

        Rectangle {
          width: parent.width
          height: 1
          color: Commons.Color.popups.border
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: root.escrowCopy
          color: Commons.Color.warning
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
        Text {
          textFormat: Text.PlainText
          width: parent.width
          text: "Trackwell Logistics is a dispatch agency, not a broker. Rates and loads are subject to confirmation; the dispatch desk approves every load, and C.H. Robinson loads follow a separate approval route."
          color: Commons.Color.muted
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          wrapMode: Text.WordWrap
        }
      }
      }
    }
  }

  Process {
    id: serverGetProc
    command: [root.serverHelper, "get"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        try {
          var parsed = JSON.parse(text)
          if (parsed && parsed.ok === true) root.serverUrl = String(parsed.baseUrl || "")
        } catch (e) {}
      }
    }
  }

  Process {
    id: serverSetProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        try {
          var parsed = JSON.parse(text)
          if (parsed && parsed.ok === true) {
            root.serverUrl = String(parsed.baseUrl || "")
            root.serverMessage = "Server saved."
            root.fetchError = ""
            if (root.hostWidget && root.hostWidget.refresh) root.hostWidget.refresh()
          } else {
            root.serverMessage = "Enter a valid HTTPS server URL."
          }
        } catch (e) {
          root.serverMessage = "Enter a valid HTTPS server URL."
        }
      }
    }
  }

  Process {
    id: serverTestProc
    command: [root.serverHelper, "test"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        try {
          var parsed = JSON.parse(text)
          root.serverMessage = parsed && parsed.ok === true
            ? "Connection OK." : "Connection unavailable."
        } catch (e) {
          root.serverMessage = "Connection unavailable."
        }
      }
    }
  }

  Process {
    id: routeProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyRoute(text)
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        if (String(text || "").trim() !== "" && root.routeError === "")
          root.routeError = "Route helper failed"
      }
    }
    onExited: function(code) {
      if (root.routeForSeq !== root.routeRequestSeq
          || root.routeForId !== Number(root.selectedId)) return
      root.routeLoading = false
      if (code !== 0 && root.routeError === "")
        root.routeError = "Route helper exited with an error."
    }
  }

  Process {
    id: ratesProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyRates(text)
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        if (String(text || "").trim() !== "" && root.ratesError === "")
          root.ratesError = "Rates helper failed"
      }
    }
    onExited: function(code) {
      root.ratesLoading = false
      if (code !== 0 && root.ratesError === "")
        root.ratesError = "Rates helper exited with an error."
    }
  }

  Process {
    id: savedProc
    command: [root.savedHelper, "load"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applySaved(text)
    }
    stderr: StdioCollector { waitForEnd: true }
    onExited: function(code) {
      root.savedBusy = false
      if (code !== 0) root.savedBusy = false
    }
  }

  Process {
    id: copyProc
    property string payload: ""
    command: ["wl-copy", "--type", "text/plain"]
    stdinEnabled: false
    onStarted: {
      if (stdinEnabled && payload !== "") {
        write(payload)
        payload = ""
        stdinEnabled = false
      }
    }
  }


  Process {
    id: queueProc
    command: []
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyQueue(text)
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        if (String(text || "").trim() !== "" && root.queueError === "")
          root.queueError = "Queue helper failed"
      }
    }
    onExited: function(code) {
      root.queueBusy = false
      if (code !== 0 && root.queueError === "")
        root.queueError = "Queue helper exited with an error."
    }
  }
}
