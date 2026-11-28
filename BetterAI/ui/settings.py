"""Desktop settings dialog, kept independent of the animated overlay."""
from PySide6.QtCore import Qt
from PySide6.QtWidgets import (QCheckBox, QComboBox, QDialog, QDialogButtonBox,
                               QFormLayout, QHBoxLayout, QLabel, QLineEdit, QSlider)


class SettingsDialog(QDialog):
    def __init__(self, aria, parent=None):
        super().__init__(parent)
        self.aria = aria
        self.setWindowTitle("Aria settings")
        self.setMinimumWidth(380)
        self.setWindowFlag(Qt.WindowStaysOnTopHint)
        form = QFormLayout(self)
        values = aria.settings_snapshot()
        self.microphone = QComboBox()
        self.microphone.addItem("Typing / listen on request", "typing")
        self.microphone.addItem("Wake word and voice", "wake")
        self.microphone.setCurrentIndex(self.microphone.findData(values["microphone"]))
        form.addRow("Microphone mode", self.microphone)
        form.addRow(QLabel("Microphone mode takes effect after restarting Aria."))
        self.checks = {}
        for key, label in (("muted", "Mute spoken replies"),
                           ("proactive", "Proactive desktop nudges (breaks, low battery, late night)"),
                           ("camera", "Camera after school (she sees whether you're here; never in lessons)")):
            box = QCheckBox(label)
            box.setChecked(values.get(key, True))
            self.checks[key] = box
            form.addRow(box)
        notice = QLabel("Camera pictures never leave the laptop and are not saved.")
        notice.setWordWrap(True)
        form.addRow(notice)
        self.quiet = QLineEdit(values["quiet_hours"])
        self.quiet.setPlaceholderText("22:30-08:30 (empty = off)")
        form.addRow("Quiet hours", self.quiet)
        form.addRow(QLabel("Pauses companion activity and posture nudges."))
        size_row = QHBoxLayout()
        self.avatar_size = QSlider(Qt.Horizontal)
        self.avatar_size.setRange(80, 250)
        self.avatar_size.setValue(round(float(values.get("avatar_size", 1.0)) * 100))
        self.avatar_size.setTickInterval(10)
        self.avatar_size.setTickPosition(QSlider.TicksBelow)
        self.size_label = QLabel(f'{self.avatar_size.value() / 100:.2f}×')
        self.size_label.setMinimumWidth(42)
        self.avatar_size.valueChanged.connect(lambda v: self.size_label.setText(f"{v / 100:.2f}×"))
        size_row.addWidget(self.avatar_size, 1)
        size_row.addWidget(self.size_label)
        form.addRow("Avatar size", size_row)
        form.addRow(QLabel("The whole box grows with her; it is kept on the screen."))
        self.error = QLabel()
        self.error.setWordWrap(True)
        self.error.setTextFormat(Qt.PlainText)
        form.addRow(self.error)
        buttons = QDialogButtonBox(QDialogButtonBox.Save | QDialogButtonBox.Cancel)
        buttons.accepted.connect(self.save)
        buttons.rejected.connect(self.reject)
        form.addRow(buttons)

    def save(self):
        values = {key: box.isChecked() for key, box in self.checks.items()}
        values.update(microphone=self.microphone.currentData(), quiet_hours=self.quiet.text().strip(),
                      avatar_size=self.avatar_size.value() / 100)
        try:
            self.aria.save_settings(values)
        except (ValueError, OSError) as e:
            self.error.setText(str(e))
            return
        self.accept()
