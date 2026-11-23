import SwiftUI
import AppKit
import UniformTypeIdentifiers
import ControlCore

struct NotesView: View {
    var onBack: (() -> Void)? = nil
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme

    @AppStorage("control.swift.notes.grid") private var gridView = true
    @State private var query = ""
    @State private var collapsed: Set<String> = []
    @State private var showNewNote = false
    @State private var editingNote: Note?
    @State private var showNewFolder = false
    @State private var editingFolder: NoteFolder?
    @State private var draggingNoteID: String?
    @State private var dropTarget: String?
    @State private var hoveredFolderID: String?

    private var folders: [NoteFolder] {
        store.data.noteFolders.sorted { $0.createdAt < $1.createdAt }
    }

    private var filteredNotes: [Note] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let notes = store.data.notes.sorted { $0.updatedAt > $1.updatedAt }
        guard !trimmed.isEmpty else { return notes }
        return notes.filter { note in
            note.content.lowercased().contains(trimmed)
                || (note.taskTitle ?? "").lowercased().contains(trimmed)
                || (note.modeName ?? "").lowercased().contains(trimmed)
                || (note.folderId.flatMap { id in folders.first { $0.id == id }?.name } ?? "ungrouped").lowercased().contains(trimmed)
        }
    }

    private var groups: [(folder: NoteFolder?, notes: [Note])] {
        var result: [(NoteFolder?, [Note])] = folders.map { folder in
            (folder, filteredNotes.filter { $0.folderId == folder.id })
        }
        let ungrouped = filteredNotes.filter { note in
            note.folderId == nil || !folders.contains { $0.id == note.folderId }
        }
        if !ungrouped.isEmpty || folders.isEmpty { result.append((nil, ungrouped)) }
        return result
    }

    var body: some View {
        GeometryReader { geometry in
        ZStack {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                toolbar
                if let message = store.obsidianMessage {
                    Text(message)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(theme.textSecondary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(theme.bgSecondary.opacity(0.6))
                        .clipShape(Capsule())
                }
                if filteredNotes.isEmpty {
                    Text("No notes yet. Use the global shortcut to capture one.")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 48)
                } else {
                    VStack(alignment: .leading, spacing: 20) {
                        ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                            groupView(group)
                        }
                    }
                }
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 32)
            .frame(maxWidth: 1024, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        if showNewNote || editingNote != nil {
            Color.black.opacity(0.001).ignoresSafeArea().onTapGesture { showNewNote = false; editingNote = nil }
            ScrollView {
                NoteEditorSheet(onClose: { showNewNote = false; editingNote = nil }, note: editingNote)
            }
            .frame(width: max(0, min(576, geometry.size.width - 32)), height: min(550, geometry.size.height * 0.85))
            .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).stroke(theme.border))
            .shadow(color: .black.opacity(0.25), radius: 25, y: 12)
        }
        if showNewFolder || editingFolder != nil {
            Color.black.opacity(0.001).ignoresSafeArea().onTapGesture { showNewFolder = false; editingFolder = nil }
            ScrollView {
                FolderEditorSheet(onClose: { showNewFolder = false; editingFolder = nil }, folder: editingFolder)
            }
                .frame(width: max(0, min(448, geometry.size.width - 32)), height: min(520, geometry.size.height * 0.85))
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
                ReactIcon(name: "arrow-left", size: 16).font(.system(size: 16)).foregroundStyle(theme.textSecondary)
                    .frame(width: 34, height: 34).background(theme.bgCard)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.plain)
            Text("Notes").font(.system(size: 24, weight: .bold)).foregroundStyle(theme.textPrimary)
            Spacer()
            HStack(spacing: 2) {
                ForEach([true, false], id: \.self) { grid in
                    Button { gridView = grid } label: {
                        ReactIcon(name: grid ? "layout-grid" : "list", size: 14)
                            .foregroundStyle(gridView == grid ? theme.textPrimary : theme.textSecondary)
                            .frame(width: 26, height: 26)
                            .background(gridView == grid ? (theme.isDark ? Color.white.opacity(0.15) : Color.black.opacity(0.1)) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                    }.buttonStyle(.plain).help(grid ? "Grid view" : "List view")
                }
            }.padding(2).background(theme.bgCard)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(theme.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            Button { showNewFolder = true } label: { HStack(spacing: 6) { ReactIcon(name: "folder-plus", size: 16); Text("New Folder") } }.buttonStyle(QuietButtonStyle())
            Button { store.showQuickCapture = true } label: { HStack(spacing: 6) { ReactIcon(name: "zap", size: 16).foregroundStyle(Color(hex: "#f59e0b")); Text("Quick Note") } }.buttonStyle(QuietButtonStyle())
            Button { showNewNote = true } label: { HStack(spacing: 6) { ReactIcon(name: "plus", size: 16); Text("New Note") } }.buttonStyle(PrimaryButtonStyle())
        }
        .padding(.bottom, 24)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.border).frame(height: 1) }
    }

    private var toolbar: some View {
        HStack {
            Button { store.exportNotesToObsidian() } label: {
                HStack(spacing: 6) { ReactIcon(name: "folder-sync", size: 14); Text("Sync \(store.data.notes.count) to Obsidian") }
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(hex: "#c084fc"))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(theme.bgCard)
                    .overlay(Capsule().stroke(theme.border, lineWidth: 1))
                    .clipShape(Capsule())
            }.buttonStyle(.plain).disabled(store.data.notes.isEmpty)
            Spacer()
        }
    }

    @ViewBuilder
    private func groupView(_ group: (folder: NoteFolder?, notes: [Note])) -> some View {
        let key = group.folder?.id ?? "__ungrouped__"
        let isCollapsed = collapsed.contains(key)
        let isTarget = dropTarget == key && draggingNoteID != nil

        VStack(alignment: .leading, spacing: 9) {
            if !folders.isEmpty {
                groupHeader(group.folder, key: key, count: group.notes.count, collapsed: isCollapsed)
            }
            if !isCollapsed {
                if group.notes.isEmpty {
                    HStack {
                        Text(draggingNoteID != nil ? "Drop here to move" : "No notes in this folder")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(theme.textMuted)
                        Spacer()
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 14)
                    .background(theme.bgSecondary.opacity(0.35))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(theme.border, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                } else if gridView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), spacing: 16)], spacing: 16) {
                        ForEach(group.notes) { note in
                            noteCard(note)
                        }
                    }
                } else {
                    VStack(spacing: 7) {
                        ForEach(group.notes) { note in
                            noteRow(note)
                        }
                    }
                }
            }
        }
        .padding(4)
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(isTarget ? theme.accent : Color.clear, lineWidth: 2)
        )
        .onDrop(of: [UTType.text], isTargeted: Binding(
            get: { dropTarget == key },
            set: { targeted in dropTarget = targeted ? key : (dropTarget == key ? nil : dropTarget) }
        )) { providers in
            guard let provider = providers.first else { return false }
            _ = provider.loadObject(ofClass: NSString.self) { object, _ in
                guard let id = object as? String else { return }
                DispatchQueue.main.async {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        store.moveNote(id, to: group.folder?.id)
                        draggingNoteID = nil
                        dropTarget = nil
                    }
                }
            }
            return true
        }
    }

    private func groupHeader(_ folder: NoteFolder?, key: String, count: Int, collapsed isCollapsed: Bool) -> some View {
        HStack(spacing: 8) {
            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    if isCollapsed { collapsed.remove(key) } else { collapsed.insert(key) }
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: isCollapsed ? "chevron.right" : "chevron.down")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(theme.textMuted)
                        .frame(width: 10)
                    if let folder {
                        let color = Color(hex: folder.color ?? "#38bdf8")
                        Image(systemName: AppIcon.symbol(for: folder.icon ?? "folder"))
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(color)
                            .frame(width: 22, height: 22)
                            .background(color.opacity(0.13))
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        Text(folder.name.uppercased())
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .tracking(0.9)
                            .foregroundStyle(theme.textSecondary)
                        if let modeID = folder.modeId, let mode = store.data.mode(id: modeID) {
                            Text("⤷ \(mode.name)")
                                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                .foregroundStyle(Color(hex: mode.color ?? "#38bdf8"))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(Color(hex: mode.color ?? "#38bdf8").opacity(0.1))
                                .clipShape(Capsule())
                        }
                    } else {
                        Image(systemName: "tray")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(theme.textMuted)
                            .frame(width: 22, height: 22)
                            .background(theme.bgSecondary.opacity(0.7))
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        Text("UNGROUPED")
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .tracking(0.9)
                            .foregroundStyle(theme.textSecondary)
                    }
                    Text("\(count)")
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(theme.textMuted)
                }
            }
            .buttonStyle(.plain)

            Spacer()

            if let folder {
                Button {
                    editingFolder = folder
                } label: {
                    ReactIcon(name: "palette", size: 12)
                }
                .buttonStyle(IconButtonStyle())
                .help("Customize folder")

                Button {
                    if store.confirm("Delete folder \"\(folder.name)\"?",
                                     count > 0 ? "Its \(count) note\(count == 1 ? "" : "s") will move to Ungrouped." : "The folder is empty.") {
                        store.deleteNoteFolder(folder.id)
                    }
                } label: {
                    ReactIcon(name: "trash-2", size: 12)
                }
                .buttonStyle(IconButtonStyle())
                .opacity(hoveredFolderID == folder.id ? 1 : 0)
                .help("Delete folder")
            }
        }
        .onHover { hoveredFolderID = $0 ? folder?.id : nil }
    }

    private func noteCard(_ note: Note) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(note.content)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.leading)
                .lineLimit(4)
                .frame(maxWidth: .infinity, alignment: .leading)

            Divider().overlay(theme.border)

            HStack(spacing: 6) {
                originChips(note)
                Spacer(minLength: 4)
                Text(noteDate(note.updatedAt))
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, minHeight: 140, alignment: .topLeading)
        .background(theme.bgCard.opacity(theme.isDark ? 0.72 : 0.92))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .opacity(draggingNoteID == note.id ? 0.4 : 1)
        .onTapGesture { editingNote = note }
        .onDrag {
            draggingNoteID = note.id
            return NSItemProvider(object: note.id as NSString)
        }
        .cardHoverLift()
        .help("Click to edit · drag onto a folder to organize")
    }

    private func noteRow(_ note: Note) -> some View {
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "note.text")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                VStack(alignment: .leading, spacing: 3) {
                    Text(note.content.replacingOccurrences(of: "\n", with: " "))
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    originChips(note)
                }
                Spacer(minLength: 6)
                Text(noteDate(note.updatedAt))
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
            }
            .contentShape(Rectangle())
            .onTapGesture { editingNote = note }

            Button {
                editingNote = note
            } label: {
                Image(systemName: "pencil")
            }
            .buttonStyle(IconButtonStyle())
            .help("Edit note")

            Button {
                if store.confirm("Delete this note?", "This cannot be undone.") {
                    store.deleteNote(note.id)
                }
            } label: {
                Image(systemName: "trash")
            }
            .buttonStyle(IconButtonStyle())
            .help("Delete note")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(theme.bgCard.opacity(theme.isDark ? 0.7 : 0.9))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(theme.border, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .opacity(draggingNoteID == note.id ? 0.4 : 1)
        .onDrag {
            draggingNoteID = note.id
            return NSItemProvider(object: note.id as NSString)
        }
    }

    @ViewBuilder
    private func originChips(_ note: Note) -> some View {
        HStack(spacing: 5) {
            if let modeName = note.modeName, !modeName.isEmpty {
                let color = Color(hex: store.data.mode(id: note.modeId)?.color ?? "#38bdf8")
                HStack(spacing: 4) {
                    Circle().fill(color).frame(width: 4, height: 4)
                    Text(modeName)
                        .lineLimit(1)
                }
                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(color)
            }
            if let taskTitle = note.taskTitle, !taskTitle.isEmpty {
                Text("· \(taskTitle)")
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(theme.textMuted)
                    .lineLimit(1)
            }
        }
    }

    private func noteDate(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.dateFormat = Calendar.current.isDateInToday(date) ? "h:mm a" : "MMM d"
        return formatter.string(from: date)
    }
}

struct NotesOverviewPanel: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    @State private var editor: Editor?

    private struct Editor: Identifiable {
        let id = UUID()
        let note: Note?
    }

    var body: some View {
        let recentNotes = store.data.notes.sorted { $0.updatedAt > $1.updatedAt }.prefix(3)
        let accent = theme.sectionAccent(for: .notes)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Label("Notes", systemImage: "note.text")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(accent)
                    .accessibilityAddTraits(.isHeader)
                    .fixedSize()
                Spacer(minLength: 0)
                Button("View all") { store.selectedTab = .notes }
                    .buttonStyle(QuietButtonStyle())
                    .fixedSize()
                Button {
                    editor = Editor(note: nil)
                } label: {
                    Label("New", systemImage: "plus")
                }
                .buttonStyle(QuietButtonStyle())
                .accessibilityLabel("New note")
                .help("New note")
                .fixedSize()
            }

            if recentNotes.isEmpty {
                Text("No notes yet.")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(theme.textSecondary)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 210), spacing: 8)], spacing: 8) {
                    ForEach(recentNotes) { note in
                        Button {
                            editor = Editor(note: note)
                        } label: {
                            Text(note.content.split(whereSeparator: \.isWhitespace).joined(separator: " "))
                                .font(.system(size: 12, weight: .medium))
                                .multilineTextAlignment(.leading)
                                .lineLimit(2)
                                .frame(maxWidth: .infinity, minHeight: 32, alignment: .topLeading)
                                .padding(10)
                                .background(theme.bgSecondary.opacity(0.35), in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(theme.border))
                                .contentShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(WorkspaceMetrics.sectionGap)
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(theme.textPrimary)
        .background {
            theme.navigationAccent(for: .notes).opacity(0.22)
                .background(theme.bgCard, in: RoundedRectangle(cornerRadius: WorkspaceMetrics.panelRadius))
                .clipShape(RoundedRectangle(cornerRadius: WorkspaceMetrics.panelRadius))
        }
        .overlay {
            RoundedRectangle(cornerRadius: WorkspaceMetrics.panelRadius)
                .strokeBorder(accent.opacity(0.35))
                .allowsHitTesting(false)
        }
        .sheet(item: $editor) { item in
            ScrollView {
                NoteEditorSheet(onClose: { editor = nil }, note: item.note)
            }
            .frame(width: 576, height: 450)
            .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
        }
    }
}

// MARK: - Note editor

private struct NoteEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    let note: Note?

    @State private var content = ""
    @State private var folderID = ""

    private var isNew: Bool { note == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(isNew ? "NEW NOTE" : "EDIT NOTE")
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .tracking(1)
                        .foregroundStyle(theme.accent)
                    if let note {
                        Text("Created \(Format.dateTime(note.createdAt))")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(theme.textMuted)
                    }
                }
                Spacer()
                Button {
                    onClose()
                } label: {
                    Image(systemName: "xmark")
                }
                .buttonStyle(IconButtonStyle())
            }

            if let note {
                HStack(spacing: 12) {
                    if let taskTitle = note.taskTitle, !taskTitle.isEmpty {
                        Label(taskTitle, systemImage: "checkmark.circle")
                    }
                    if let modeName = note.modeName, !modeName.isEmpty {
                        Label(modeName, systemImage: "shield.lefthalf.filled")
                    }
                }
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(theme.textMuted)
            }

            ThemedTextEditor(text: $content, minHeight: 240)
                .overlay(alignment: .topLeading) {
                    if content.isEmpty {
                        Text("Write it down… Markdown supported")
                            .font(.system(size: 13))
                            .foregroundStyle(theme.textMuted)
                            .padding(.horizontal, 13)
                            .padding(.vertical, 16)
                            .allowsHitTesting(false)
                    }
                }

            HStack(spacing: 10) {
                FieldLabel(text: "Folder")
                Picker("", selection: $folderID) {
                    Text("Ungrouped").tag("")
                    ForEach(store.data.noteFolders) { folder in
                        Text(folder.name).tag(folder.id)
                    }
                }
                .labelsHidden()
                .frame(maxWidth: 220)

                Spacer()

                if let note {
                    Button {
                        if store.confirm("Delete this note?", "This cannot be undone.") {
                            store.deleteNote(note.id)
                            onClose()
                        }
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                    .buttonStyle(QuietButtonStyle())
                }

                Button("Cancel") { onClose() }
                    .buttonStyle(QuietButtonStyle())
                    .keyboardShortcut(.cancelAction)

                Button {
                    save()
                } label: {
                    Label("Save", systemImage: "checkmark")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .keyboardShortcut(.return, modifiers: [.command])
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity)
        .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
        .onAppear {
            content = note?.content ?? ""
            folderID = note?.folderId ?? ""
        }
    }

    private func save() {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if var existing = note {
            existing.content = String(trimmed.prefix(20_000))
            existing.folderId = folderID.isEmpty ? nil : folderID
            store.updateNote(existing)
        } else if let created = store.addNote(trimmed, folderId: folderID.isEmpty ? nil : folderID) {
            _ = created
        }
        onClose()
    }
}

// MARK: - Folder editor

private struct FolderEditorSheet: View {
    @EnvironmentObject private var store: ControlStore
    @Environment(\.theme) private var theme
    let onClose: () -> Void

    let folder: NoteFolder?

    @State private var name = ""
    @State private var color = "#38bdf8"
    @State private var icon = "Folder"
    @State private var modeID = ""

    private let colors = ["#38bdf8", "#10b981", "#f59e0b", "#8b5cf6", "#f43f5e", "#ec4899", "#06b6d4", "#84cc16", "#64748b"]
    private let icons = ["Folder", "Book", "Target", "Code", "Brain", "Trophy", "Briefcase", "Coffee", "Heart", "Star"]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text(folder == nil ? "New Folder" : "Customize Folder")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                Spacer()
                Button { onClose() } label: { Image(systemName: "xmark") }
                    .buttonStyle(IconButtonStyle())
            }

            HStack(spacing: 12) {
                Image(systemName: AppIcon.symbol(for: icon))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color(hex: color))
                    .frame(width: 42, height: 42)
                    .background(Color(hex: color).opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(name.isEmpty ? "Folder name" : name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                    Text(modeID.isEmpty ? "No linked mode" : "Auto-files notes from \(store.data.mode(id: modeID)?.name ?? "mode")")
                        .font(.system(size: 10.5))
                        .foregroundStyle(theme.textMuted)
                }
            }

            VStack(alignment: .leading, spacing: 5) {
                FieldLabel(text: "Name")
                ThemedField(placeholder: "e.g. 25 English", text: $name)
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Color")
                HStack(spacing: 8) {
                    ForEach(colors, id: \.self) { value in
                        Button {
                            color = value
                        } label: {
                            Circle()
                                .fill(Color(hex: value))
                                .frame(width: 22, height: 22)
                                .overlay(Circle().stroke(Color.white.opacity(color == value ? 0.9 : 0), lineWidth: 2))
                                .overlay(Circle().stroke(theme.border, lineWidth: color == value ? 0 : 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Icon")
                HStack(spacing: 7) {
                    ForEach(icons, id: \.self) { value in
                        Button {
                            icon = value
                        } label: {
                            Image(systemName: AppIcon.symbol(for: value))
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(icon == value ? Color(hex: color) : theme.textSecondary)
                                .frame(width: 30, height: 30)
                                .background(icon == value ? Color(hex: color).opacity(0.14) : theme.bgSecondary.opacity(0.6))
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                FieldLabel(text: "Linked Mode")
                Picker("", selection: $modeID) {
                    Text("No linked mode").tag("")
                    ForEach(store.data.modes) { mode in
                        Text(mode.name).tag(mode.id)
                    }
                }
                .labelsHidden()
                Text("Quick notes captured while this mode runs file into the folder automatically.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(theme.textMuted)
            }

            HStack {
                if let folder {
                    Button {
                        if store.confirm("Delete folder \"\(folder.name)\"?", "Its notes will move to Ungrouped.") {
                            store.deleteNoteFolder(folder.id)
                            onClose()
                        }
                    } label: {
                        Label("Delete Folder", systemImage: "trash")
                    }
                    .buttonStyle(QuietButtonStyle())
                }
                Spacer()
                Button("Cancel") { onClose() }
                    .buttonStyle(QuietButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button {
                    save()
                } label: {
                    Label(folder == nil ? "Create Folder" : "Save", systemImage: "checkmark")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity)
        .background(theme.isDark ? Color(hex: "#0f111c") : Color.white)
        .onAppear {
            name = folder?.name ?? ""
            color = folder?.color ?? "#38bdf8"
            icon = folder?.icon ?? "Folder"
            modeID = folder?.modeId ?? ""
        }
    }

    private func save() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if var existing = folder {
            existing.name = trimmed
            existing.color = color
            existing.icon = icon
            existing.modeId = modeID.isEmpty ? nil : modeID
            store.updateNoteFolder(existing)
        } else {
            let created = store.addNoteFolder(trimmed, modeId: modeID.isEmpty ? nil : modeID)
            var updated = created
            updated.color = color
            updated.icon = icon
            store.updateNoteFolder(updated)
        }
        onClose()
    }
}
