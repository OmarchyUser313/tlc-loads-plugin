import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Ui

BarWidget {
  id: root
  moduleName: "trackwell0.dispatch"

  property var report: null
  property string fetchError: ""
  property bool loading: false

  readonly property var posts: report && report.posts ? report.posts : []
  readonly property int openCount: posts.length
  readonly property bool offline: !!(report && report.offline)
  readonly property string label: loading && !report
    ? "TLC …"
    : (fetchError !== "" && !report ? "TLC !" : "TLC " + openCount)
  readonly property string statusText: report
    ? (openCount + " open loads" + (offline ? " · saved copy" : " · live"))
    : (loading ? "Loading TLC Loads" : "TLC Loads unavailable")

  readonly property string fetcher: String(Qt.resolvedUrl("bin/tlc-fetch"))
    .replace(/^file:\/\//, "")
  readonly property string queueHelper: String(Qt.resolvedUrl("bin/tlc-queue"))
    .replace(/^file:\/\//, "")
  readonly property string cacheDir: setting("cacheDir", "")
  readonly property string queueDir: setting("queueDir", "")

  function refresh() {
    if (fetchProc.running) return
    loading = true
    fetchError = ""
    fetchProc.running = true
  }

  function applyFetch(raw) {
    var text = String(raw || "").trim()
    if (!text) return
    try {
      var parsed = JSON.parse(text)
      if (!parsed || parsed.ok !== true) {
        fetchError = parsed && parsed.error ? String(parsed.error) : "Fetch failed"
        return
      }
      report = parsed
      fetchError = ""
      injectPanel()
    } catch (e) {
      fetchError = "Invalid board response"
    }
  }

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
    if ("report" in target) target.report = root.report
    if ("loading" in target) target.loading = root.loading
    if ("fetchError" in target) target.fetchError = root.fetchError
  }

  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false

  function open() {
    if (panelLoader.item && panelLoader.item.openFromHotkey)
      panelLoader.item.openFromHotkey()
  }

  function close() {
    if (panelLoader.item && panelLoader.item.close)
      panelLoader.item.close()
  }

  readonly property bool popoutSwitchClosing: panelLoader.item
    ? panelLoader.item.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panelLoader.item && panelLoader.item.closeForPopoutSwitch)
      panelLoader.item.closeForPopoutSwitch()
  }

  visible: true
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()
  onReportChanged: injectPanel()

  Timer {
    interval: 300000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: root.refresh()
  }

  Process {
    id: fetchProc
    command: root.cacheDir !== ""
      ? [root.fetcher, "--cache-dir", root.cacheDir]
      : [root.fetcher]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyFetch(text)
    }
    stderr: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        if (String(text || "").trim() !== "" && root.fetchError === "")
          root.fetchError = "Board fetch failed"
      }
    }
    onExited: function(code) {
      root.loading = false
      if (code !== 0 && root.fetchError === "")
        root.fetchError = "Board fetch failed"
      // Report/loading are assigned before onExited; re-inject so a fresh,
      // cached, empty, or failed fetch always clears the panel's "Loading…".
      root.injectPanel()
    }
  }

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.label
    active: root.offline || root.fetchError !== ""
    tooltipText: root.statusText
    onPressed: function(buttonCode) {
      if (buttonCode === Qt.RightButton) root.refresh()
      else root.open()
    }
  }

  ShellIpc {
    target: "trackwell0.dispatch"

    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.opened ? root.close() : root.open() }
    function refresh(): void { root.refresh() }
  }
}
