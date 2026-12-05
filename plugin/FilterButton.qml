import QtQuick
import qs.Commons
import qs.Ui

Button {
  id: root

  selected: active
  bordered: true
  focusable: true
  fontFamily: Style.font.family
  fontSize: Style.font.caption
  horizontalPadding: Style.spacing.controlPaddingX
}
