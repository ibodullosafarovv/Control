import SwiftUI
import AppKit
import ControlCore

// MARK: - Modes

private struct ModeCardEntrance: ViewModifier {
    let index: Int
    let reducedMotion: Bool

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @State private var appeared = false

    func body(content: Content) -> some View {
        let animate = !reducedMotion && !systemReduceMotion
        let visible = appeared || !animate

        content
            .opacity(visible ? 1 : 0)
            .offset(y: visible ? 0 : 12)
            .scaleEffect(visible ? 1 : 0.98)
            .onAppear {
                guard !appeared else { return }
                let entrance = Animation.easeOut(duration: 0.42).delay(min(Double(index) * 0.045, 0.27))
                withAnimation(animate ? entrance : nil) { appeared = true }
            }
    }
}

struct ModesView: View {
    var onBack: (() -> Void)? = nil
    var onSelectMode: ((StudyMode) -> Void)? = nil
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @AppStorage("modeViewPreference") private var modeView = "grid"
    @State private var collapsedFolders: Set<String> = []
    @State private var editingMode: StudyMode?
    @State private var showModeEditor = false
    @State private var editingFolder: ModeFolder?
    @State private var showFolderEditor = false

    private var folders: [ModeFolder] { store.data.modeFolders.sorted { $0.createdAt < $1.createdAt } }
    private var ungrouped: [StudyMode] {
        store.data.modes.filter { mode in
            mode.folderId == nil || !folders.contains(where: { $0.id == mode.folderId })
        }.sorted { $0.order < $1.order }
    }

    var body: some View {
        GeometryReader { geometry in
        ZStack {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                if folders.isEmpty {
                    modeGrid(ungrouped)
                } else {
                    ForEach(folders) { folder in
                        folderSection(folder)
                    }
                    if !ungrouped.isEmpty {
                        folderSection(nil)
                    }
                }
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 32)
            .frame(maxWidth: 1024, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        if showModeEditor, let mode = editingMode {
            ModeEditorPopup(mode: mode, isNew: !store.data.modes.contains(where: { $0.id == mode.id })) {
                showModeEditor = false
            }
        }
        if showFolderEditor {
            Color.black.opacity(0.001).ignoresSafeArea().onTapGesture { showFolderEditor = false }
            ScrollView {
                FolderEditorSheet(folder: editingFolder, onClose: { showFolderEditor = false })
            }
                .frame(width: max(0, min(448, geometry.size.width - 32)), height: min(380, geometry.size.height * 0.9))
                .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 24))
                .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
        }
        }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button { onBack?() } label: {
                ReactIcon(name: "arrow-left", size: 16).font(.system(size: 16))
                    .foregroundStyle(theme.textSecondary).frame(width: 34, height: 34)
                    .background(theme.bgCard)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.plain)
            Text("Modes").font(.system(size: 24, weight: .bold)).foregroundStyle(theme.textPrimary)
            Spacer()
            HStack(spacing: 2) {
                ForEach(["grid", "list"], id: \.self) { view in
                    Button { modeView = view } label: {
                        ReactIcon(name: view == "grid" ? "layout-grid" : "list", size: 14)
                            .foregroundStyle(modeView == view ? theme.textPrimary : theme.textSecondary)
                            .frame(width: 26, height: 26)
                            .background(modeView == view ? (theme.isDark ? Color.white.opacity(0.15) : Color.black.opacity(0.1)) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                    }.buttonStyle(.plain).help(view == "grid" ? "Grid view" : "List view")
                }
            }.padding(2).background(theme.bgCard)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            Button { editingFolder = nil; showFolderEditor = true } label: {
                HStack(spacing: 6) { ReactIcon(name: "folder-plus", size: 16); Text("New Folder") }
            }.buttonStyle(QuietButtonStyle())
            Button {
                editingMode = StudyMode(name: "New Mode", order: store.data.modes.count)
                showModeEditor = true
            } label: { HStack(spacing: 6) { ReactIcon(name: "plus", size: 16); Text("Create Mode") } }
                .buttonStyle(PrimaryButtonStyle())
        }
        .padding(.bottom, 24)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
    }

    private func folderSection(_ folder: ModeFolder?) -> some View {
        let modes = folder.map { item in
            store.data.modes.filter { $0.folderId == item.id }.sorted { $0.order < $1.order }
        } ?? ungrouped
        let key = folder?.id ?? "ungrouped"
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Button {
                    if collapsedFolders.contains(key) { collapsedFolders.remove(key) } else { collapsedFolders.insert(key) }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: collapsedFolders.contains(key) ? "chevron.right" : "chevron.down")
                        Image(systemName: folder == nil ? "square.grid.2x2" : AppIcon.symbol(for: folder?.icon ?? "folder"))
                            .foregroundStyle(folder.flatMap { $0.color }.map { Color(hex: $0) } ?? theme.textMuted)
                        Text((folder?.name ?? "Ungrouped").uppercased()).tracking(1.2)
                        Text("\(modes.count)").foregroundStyle(theme.textMuted)
                    }
                    .font(.system(size: 11, weight: .bold, design: .monospaced)).foregroundStyle(theme.textSecondary)
                }.buttonStyle(.plain)
                Spacer()
                if let folder {
                    Button { editingFolder = folder; showFolderEditor = true } label: {
                        Image(systemName: "paintpalette").foregroundStyle(theme.textMuted)
                    }.buttonStyle(.plain).help("Edit folder")
                    Button {
                        if store.confirm("Delete \"\(folder.name)\"?", "Modes inside will move to Ungrouped.") { store.deleteModeFolder(folder.id) }
                    } label: { Image(systemName: "trash").foregroundStyle(theme.textMuted) }.buttonStyle(.plain)
                }
            }
            if !collapsedFolders.contains(key) {
                if modes.isEmpty {
                    Text("Drop modes here").font(.system(size: 12, design: .monospaced)).foregroundStyle(theme.textMuted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(14)
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border, style: StrokeStyle(lineWidth: 1, dash: [4])))
                } else { modeGrid(modes) }
            }
        }
        .onDrop(of: [.text], isTargeted: nil) { providers in
            guard let provider = providers.first else { return false }
            _ = provider.loadObject(ofClass: String.self) { id, _ in
                guard let id else { return }
                DispatchQueue.main.async { store.moveMode(id, toFolder: folder?.id) }
            }
            return true
        }
    }

    @ViewBuilder private func modeGrid(_ modes: [StudyMode]) -> some View {
        if modeView == "list" {
            VStack(spacing: 8) { ForEach(modes) { mode in modeRow(mode).onDrag { NSItemProvider(object: mode.id as NSString) } } }
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 16)], spacing: 16) {
                ForEach(Array(modes.enumerated()), id: \.element.id) { index, mode in
                    modeCard(mode)
                        .modifier(ModeCardEntrance(index: index, reducedMotion: store.data.settings.reducedMotion))
                        .onDrag { NSItemProvider(object: mode.id as NSString) }
                }
            }
        }
    }

    private func groupLabel(_ mode: StudyMode) -> String {
        folders.first(where: { $0.id == mode.folderId })?.name ?? "Ungrouped"
    }

    private func modeIcon(_ mode: StudyMode) -> some View {
        let color = Color(hex: mode.color ?? "#38bdf8")
        return ReactIcon(name: mode.icon ?? "Shield", size: 16)
            .foregroundStyle(color)
            .frame(width: 32, height: 32).background(theme.isDark ? Color.white.opacity(0.035) : Color.white.opacity(0.75))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border))
            .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private func modeCard(_ mode: StudyMode) -> some View {
        let color = Color(hex: mode.color ?? "#38bdf8")
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                modeIcon(mode)
                VStack(alignment: .leading, spacing: 3) {
                    Text(mode.name).font(.system(size: 14, weight: .bold)).foregroundStyle(theme.textPrimary).lineLimit(1)
                    Text(groupLabel(mode)).font(.system(size: 11, weight: .medium)).foregroundStyle(theme.textSecondary)
                }
                Spacer()
                Circle().fill(color).frame(width: 10, height: 10).shadow(color: color, radius: 8)
            }
            HStack(spacing: 6) { tag("\(mode.blocklist.count) Websites"); tag("\(mode.blockedApps.count) Apps") }
            HStack(spacing: 6) {
                Button { start(mode) } label: { HStack(spacing: 6) { Image(systemName: "checkmark").font(.system(size: 10)); Text("Use for Focus") }.font(.system(size: 12, weight: .semibold)).padding(.horizontal, 12).padding(.vertical, 6).foregroundStyle(theme.accentText).background(theme.accent).clipShape(RoundedRectangle(cornerRadius: 12)) }.buttonStyle(.plain)
                Button { editingMode = mode; showModeEditor = true } label: { HStack(spacing: 6) { ReactIcon(name: "pencil", size: 14); Text("Configure") }.font(.system(size: 12, weight: .semibold)).padding(.horizontal, 12).padding(.vertical, 6).foregroundStyle(theme.textPrimary).background(theme.bgCard).overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border)).clipShape(RoundedRectangle(cornerRadius: 12)) }.buttonStyle(.plain)
                Spacer(minLength: 0)
                modeActions(mode)
            }.padding(.top, 12).overlay(alignment: .top) { Rectangle().fill(theme.border).frame(height: 1) }
        }
        .padding(20).frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.bgCard.opacity(theme.isDark ? 0.7 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 24))
        .cardHoverLift()
    }

    private func modeRow(_ mode: StudyMode) -> some View {
        HStack(spacing: 12) {
            modeIcon(mode)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(mode.name).font(.system(size: 14, weight: .bold)).foregroundStyle(theme.textPrimary)
                    Circle().fill(Color(hex: mode.color ?? "#38bdf8")).frame(width: 6, height: 6)
                }
                Text("\(groupLabel(mode))  ·  \(mode.blocklist.count) sites · \(mode.blockedApps.count) apps")
                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(theme.textSecondary).lineLimit(1)
            }
            Spacer()
            Button { start(mode) } label: { Label("Use for Focus", systemImage: "checkmark") }.buttonStyle(PrimaryButtonStyle())
            Button { editingMode = mode; showModeEditor = true } label: { Image(systemName: "pencil") }.buttonStyle(.plain).foregroundStyle(theme.textSecondary)
            modeActions(mode)
        }.padding(.horizontal, 16).padding(.vertical, 12)
            .background(theme.bgCard.opacity(theme.isDark ? 0.7 : 0.92))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func modeActions(_ mode: StudyMode) -> some View {
        HStack(spacing: 8) {
            Button { duplicate(mode) } label: { ReactIcon(name: "copy", size: 14) }.help("Duplicate mode")
            Button {
                if store.confirm("Delete \"\(mode.name)\"?", "This cannot be undone. Sessions already logged keep their history.") { store.deleteMode(mode.id) }
            } label: { ReactIcon(name: "trash-2", size: 14) }.disabled(store.data.modes.count <= 1).help("Delete mode")
        }.buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(theme.textMuted)
    }

    private func tag(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10, design: .monospaced))
            .foregroundStyle(theme.textSecondary)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(theme.isDark ? Color.white.opacity(0.035) : Color.white.opacity(0.75))
            .overlay(Capsule().stroke(theme.border))
            .clipShape(Capsule())
    }

    private func modeDescription(_ mode: StudyMode) -> String {
        if mode.isChillMode == true { return "Free time · no restrictions" }
        if mode.blockingStrategy == "selfcontrol" { return "SelfControl strategy" }
        if mode.blockingStrategy == "none" { return "Timer only · no shield" }
        return "DNS + app shield"
    }

    private func start(_ mode: StudyMode) {
        if let onSelectMode { onSelectMode(mode) }
        else { store.data.settings.defaultModeId = mode.id }
    }

    private func duplicate(_ mode: StudyMode) {
        var copy = mode
        copy.id = ControlID.make("mode")
        copy.name = "\(mode.name) copy"
        copy.isDefault = false
        copy.order = store.data.modes.count
        copy.createdAt = Date()
        store.data.modes.append(copy)
        store.toast = "Mode duplicated."
    }
}

// MARK: - Mode editor

struct ModeEditorPopup: View {
    @Environment(\.theme) private var theme

    let mode: StudyMode
    var isNew = false
    var editsDefault = false
    let onClose: () -> Void

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color.black.opacity(theme.isDark ? 0.30 : 0.18)
                    .ignoresSafeArea()
                    .onTapGesture(perform: onClose)
                    .accessibilityHidden(true)
                ModeEditorSheet(mode: mode, isNew: isNew, editsDefault: editsDefault, onClose: onClose)
                    .frame(width: max(0, min(576, geometry.size.width - 32)),
                           height: min(650, geometry.size.height * 0.92))
                    .background(theme.bgCard)
                    .clipShape(RoundedRectangle(cornerRadius: 24))
                    .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
                    .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
                    .accessibilityAddTraits(.isModal)
            }
        }
        .onExitCommand(perform: onClose)
    }
}

private struct ModeEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    let isNew: Bool
    let editsDefault: Bool

    @State private var draft: StudyMode
    @State private var blocklistText: String
    @State private var allowlistText: String
    @State private var blockedAppsText: String
    @State private var allowedAppsText: String
    @State private var tab: Int

    init(mode: StudyMode, isNew: Bool, editsDefault: Bool, onClose: @escaping () -> Void) {
        self.onClose = onClose
        self.isNew = isNew
        self.editsDefault = editsDefault
        _draft = State(initialValue: mode)
        _tab = State(initialValue: editsDefault ? 1 : 0)
        _blocklistText = State(initialValue: mode.blocklist.joined(separator: "\n"))
        _allowlistText = State(initialValue: mode.allowlist.joined(separator: "\n"))
        _blockedAppsText = State(initialValue: mode.blockedApps.joined(separator: "\n"))
        _allowedAppsText = State(initialValue: (mode.allowedApps ?? []).joined(separator: "\n"))
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(theme.border)
            HStack(spacing: 2) {
                tabButton("Basics", 0)
                tabButton("Websites", 1)
                tabButton("Apps", 2)
                tabButton("Timing", 3)
                Spacer()
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch tab {
                    case 0: basics
                    case 1: websites
                    case 2: apps
                    default: timing
                    }
                }
                .padding(20)
            }

            Divider().overlay(theme.border)
            HStack {
                if !isNew && !editsDefault {
                    Button(role: .destructive) {
                        if store.confirm("Delete \"\(draft.name)\"?", "This cannot be undone.") {
                            store.deleteMode(draft.id)
                            onClose()
                        }
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                    .buttonStyle(QuietButtonStyle())
                    .disabled(store.data.modes.count <= 1)
                }
                Spacer()
                Button("Cancel") { onClose() }
                    .buttonStyle(QuietButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button(isNew ? "Create mode" : "Save") { save() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(draft.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(20)
        }
        .frame(maxWidth: .infinity)
        .frame(maxHeight: .infinity)
        .background(theme.bgCard)
    }

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color(hex: draft.color ?? "#38bdf8").opacity(0.15))
                    .frame(width: 44, height: 44)
                Image(systemName: AppIcon.symbol(for: draft.icon))
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(Color(hex: draft.color ?? "#38bdf8"))
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(editsDefault ? "Edit Default Mode" : isNew ? "Create a mode" : "Configure mode")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                Text("A reusable shield profile for focused work.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(theme.textMuted)
            }
            Spacer()
            Button { onClose() } label: { Image(systemName: "xmark") }
                .buttonStyle(IconButtonStyle())
        }
        .padding(20)
    }

    private func tabButton(_ title: String, _ index: Int) -> some View {
        Button {
            tab = index
        } label: {
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(tab == index ? theme.accentText : theme.textSecondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(tab == index ? theme.accent : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private var basics: some View {
        VStack(alignment: .leading, spacing: 16) {
            field("Name") {
                ThemedField(placeholder: "Mode name", text: $draft.name)
            }
            field("Description") {
                ThemedField(placeholder: "Optional note about this mode",
                            text: Binding(get: { draft.description ?? "" },
                                          set: { draft.description = $0.isEmpty ? nil : $0 }))
            }
            HStack(spacing: 16) {
                field("Icon") {
                    LazyVGrid(columns: Array(repeating: GridItem(.fixed(32), spacing: 6), count: 8), spacing: 6) {
                        ForEach(Self.icons, id: \.0) { name, symbol in
                            Button {
                                draft.icon = name
                            } label: {
                                Image(systemName: symbol)
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(draft.icon == name ? theme.accentText : theme.textSecondary)
                                    .frame(width: 30, height: 30)
                                    .background(draft.icon == name ? theme.accent : theme.bgSecondary.opacity(0.6))
                                    .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            field("Color") {
                HStack(spacing: 8) {
                    ForEach(Self.colors, id: \.self) { hex in
                        Button {
                            draft.color = hex
                        } label: {
                            Circle()
                                .fill(Color(hex: hex))
                                .frame(width: 22, height: 22)
                                .overlay(Circle().stroke(theme.textPrimary.opacity(draft.color == hex ? 0.9 : 0), lineWidth: 2))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            field("Blocking strategy") {
                Picker("", selection: $draft.blockingStrategy) {
                    Text("Dynamic hosts + app shield").tag("dynamic_hosts")
                    Text("SelfControl (irreversible)").tag("selfcontrol")
                    Text("None (timer only)").tag("none")
                }
                .labelsHidden()
            }
            if !editsDefault {
                field("Folder") {
                    Picker("", selection: Binding(
                        get: { draft.folderId ?? "" },
                        set: { draft.folderId = $0.isEmpty ? nil : $0 }
                    )) {
                        Text("Ungrouped").tag("")
                        ForEach(store.data.modeFolders) { folder in
                            Text(folder.name).tag(folder.id)
                        }
                    }
                    .labelsHidden()
                }
            }
            ToggleRow(title: "Chill mode",
                      detail: "No blocking, no cycle pressure. Good for free time.",
                      isOn: Binding(get: { draft.isChillMode == true }, set: { draft.isChillMode = $0 }))
            ToggleRow(title: "Count toward stats",
                      detail: "Include sessions from this mode in history and streaks.",
                      isOn: Binding(get: { draft.countTowardStats != false }, set: { draft.countTowardStats = $0 }))
            if !editsDefault {
                ToggleRow(title: "Default mode",
                          detail: "Preselect this mode when Control opens.",
                          isOn: Binding(
                            get: { store.data.settings.defaultModeId == draft.id },
                            set: { if $0 { store.data.settings.defaultModeId = draft.id } }
                          ))
            }

        }
    }

    private var websites: some View {
        VStack(alignment: .leading, spacing: 16) {
            field("Restriction style") {
                Picker("", selection: $draft.websiteRestrictionMode) {
                    Text("Block listed sites").tag("blocklist")
                    Text("Allow only listed sites").tag("allowlist")
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }
            field(draft.websiteRestrictionMode == "allowlist" ? "Allowed websites" : "Blocked websites") {
                VStack(alignment: .leading, spacing: 6) {
                    Text("One domain per line. Subdomains are covered automatically.")
                        .font(.system(size: 10))
                        .foregroundStyle(theme.textMuted)
                    ThemedTextEditor(text: draft.websiteRestrictionMode == "allowlist" ? $allowlistText : $blocklistText,
                                     minHeight: 220)
                }
            }
            if draft.websiteRestrictionMode == "blocklist" {
                Button("Add common distraction sites") {
                    let existing = Set(blocklistText.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) })
                    let additions = DefaultData.blocklist.filter { !existing.contains($0) }
                    blocklistText = (blocklistText.components(separatedBy: .newlines) + additions).filter { !$0.isEmpty }.joined(separator: "\n")
                }
                .buttonStyle(QuietButtonStyle())
            }
        }
    }

    private var apps: some View {
        VStack(alignment: .leading, spacing: 16) {
            field("App restriction style") {
                Picker("", selection: $draft.appRestrictionMode) {
                    Text("Block listed apps").tag("blocklist")
                    Text("Allow only listed apps").tag("allowlist")
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }
            field(draft.appRestrictionMode == "allowlist" ? "Allowed apps" : "Blocked apps") {
                VStack(alignment: .leading, spacing: 6) {
                    Text("One app name or path per line. Control matches running applications by name, bundle ID and executable.")
                        .font(.system(size: 10))
                        .foregroundStyle(theme.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                    ThemedTextEditor(text: draft.appRestrictionMode == "allowlist" ? $allowedAppsText : $blockedAppsText,
                                     minHeight: 200)
                }
            }
            Menu {
                let running = NSWorkspace.shared.runningApplications
                    .filter { $0.activationPolicy == .regular }
                    .compactMap { $0.localizedName }
                    .uniqued()
                    .sorted()
                ForEach(running, id: \.self) { name in
                    Button(name) {
                        if draft.appRestrictionMode == "allowlist" {
                            allowedAppsText = append(name, to: allowedAppsText)
                        } else {
                            blockedAppsText = append(name, to: blockedAppsText)
                        }
                    }
                }
            } label: {
                Label("Add running app…", systemImage: "plus.circle")
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
        }
    }

    private var timing: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("These legacy timing values are used when a task does not define its own work block and break.")
                .font(.system(size: 10.5))
                .foregroundStyle(theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 14) {
                numberField("Work minutes", value: Binding(
                    get: { draft.workDuration ?? 25 },
                    set: { draft.workDuration = $0 }
                ), range: 1...180)
                numberField("Break minutes", value: Binding(
                    get: { draft.breakDuration ?? 5 },
                    set: { draft.breakDuration = $0 }
                ), range: 0...60)
                numberField("Cycles", value: Binding(
                    get: { draft.cycles ?? 1 },
                    set: { draft.cycles = $0 }
                ), range: 1...12)
            }
            HStack(spacing: 14) {
                numberField("Long break minutes", value: Binding(
                    get: { draft.longBreakDuration ?? 0 },
                    set: { draft.longBreakDuration = $0 }
                ), range: 0...120)
                numberField("Long break every", value: Binding(
                    get: { draft.longBreakInterval ?? 0 },
                    set: { draft.longBreakInterval = $0 }
                ), range: 0...12)
            }
            ToggleRow(title: "Allow websites during breaks",
                      detail: "Release site blocking while resting between cycles.",
                      isOn: Binding(get: { draft.allowBreakWebsites != false }, set: { draft.allowBreakWebsites = $0 }))
        }
    }

    private func field<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            FieldLabel(text: label)
            content()
        }
    }

    private func numberField(_ label: String, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            FieldLabel(text: label)
            Stepper(value: value, in: range) {
                Text("\(value.wrappedValue)")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .foregroundStyle(theme.textPrimary)
            }
            .controlSize(.small)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func append(_ value: String, to text: String) -> String {
        var lines = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
        lines.removeAll { $0.isEmpty }
        if !lines.contains(value) { lines.append(value) }
        return lines.joined(separator: "\n")
    }

    private func save() {
        draft.name = draft.name.trimmingCharacters(in: .whitespacesAndNewlines)
        draft.blocklist = lines(blocklistText)
        draft.allowlist = lines(allowlistText)
        draft.blockedApps = lines(blockedAppsText)
        draft.allowedApps = lines(allowedAppsText)
        if draft.blockingStrategy.isEmpty { draft.blockingStrategy = "dynamic_hosts" }
        if editsDefault {
            store.updateDefaultMode(draft)
        } else if isNew {
            draft.order = store.data.modes.count
            draft.createdAt = Date()
            store.data.modes.append(draft)
            if store.data.settings.defaultModeId.isEmpty {
                store.data.settings.defaultModeId = draft.id
            }
        } else {
            store.updateMode(draft)
        }
        onClose()
    }

    private func lines(_ text: String) -> [String] {
        Array(Set(text.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty })).sorted()
    }

    static let icons: [(String, String)] = [
        ("brain", "brain.head.profile"), ("book", "book.closed"), ("trophy", "trophy"),
        ("coffee", "cup.and.saucer"), ("shield", "shield.lefthalf.filled"), ("target", "target"),
        ("code", "chevron.left.forwardslash.chevron.right"), ("music", "headphones"),
        ("pen", "pencil.and.scribble"), ("flame", "flame"), ("moon", "moon.stars"),
        ("sun", "sun.max"), ("heart", "heart"), ("star", "star"),
        ("dumbbell", "dumbbell"), ("language", "globe"), ("calculator", "function"),
        ("palette", "paintpalette")
    ]

    static let colors = ["#38bdf8", "#10b981", "#f59e0b", "#f43f5e", "#a855f7", "#22d3ee", "#84cc16", "#fb7185", "#64748b"]
}

// MARK: - Folder editor

private struct FolderEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    let folder: ModeFolder?

    @State private var name: String
    @State private var color: String
    @State private var icon: String

    init(folder: ModeFolder?, onClose: @escaping () -> Void) {
        self.onClose = onClose
        self.folder = folder
        _name = State(initialValue: folder?.name ?? "")
        _color = State(initialValue: folder?.color ?? "#38bdf8")
        _icon = State(initialValue: folder?.icon ?? "folder")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(folder == nil ? "New folder" : "Edit folder")
                .font(.system(size: 16, weight: .bold))
                .foregroundStyle(theme.textPrimary)

            VStack(alignment: .leading, spacing: 5) {
                FieldLabel(text: "Name")
                ThemedField(placeholder: "e.g. School, Languages…", text: $name)
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Color")
                HStack(spacing: 8) {
                    ForEach(ModeEditorSheet.colors, id: \.self) { hex in
                        Button {
                            color = hex
                        } label: {
                            Circle()
                                .fill(Color(hex: hex))
                                .frame(width: 22, height: 22)
                                .overlay(Circle().stroke(theme.textPrimary.opacity(color == hex ? 0.9 : 0), lineWidth: 2))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Icon")
                HStack(spacing: 6) {
                    ForEach(["folder", "graduationcap", "globe", "brain", "book", "trophy", "star"], id: \.self) { symbol in
                        Button {
                            icon = symbol
                        } label: {
                            Image(systemName: AppIcon.symbol(for: symbol))
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(icon == symbol ? theme.accentText : theme.textSecondary)
                                .frame(width: 30, height: 30)
                                .background(icon == symbol ? theme.accent : theme.bgSecondary.opacity(0.6))
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Spacer()

            HStack {
                Spacer()
                Button("Cancel") { onClose() }
                    .buttonStyle(QuietButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button(folder == nil ? "Create" : "Save") {
                    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty else { return }
                    if var folder {
                        folder.name = trimmed
                        folder.color = color
                        folder.icon = icon
                        store.updateModeFolder(folder)
                    } else {
                        var created = store.addModeFolder(trimmed)
                        created.color = color
                        created.icon = icon
                        store.updateModeFolder(created)
                    }
                    onClose()
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity)
        .frame(height: 380)
        .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
    }
}

private extension Array where Element: Hashable {
    func uniqued() -> [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}
