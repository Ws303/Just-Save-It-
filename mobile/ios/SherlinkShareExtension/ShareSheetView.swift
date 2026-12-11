import Combine
import SwiftUI
import UIKit

enum ShareLoginStep {
    case login
    case forgotPassword
    case forgotPasswordSent
    case loginSuccess
}

@MainActor
final class ShareSheetViewModel: ObservableObject {
    @Published var session: ShareAuthSession?
    @Published var sharedUrl: String = ""
    @Published var titleText: String = ""
    @Published var noteText: String = ""
    @Published var customTagText: String = ""

    @Published var folders: [ShareFolder] = []
    @Published var selectedFolderId: String? = nil

    @Published var userTags: [ShareTag] = []
    @Published var selectedTags: [String] = []

    @Published var previewData: SharePreviewResponse? = nil
    @Published var isLoadingPreview: Bool = false

    @Published var reminderMenuOpen: Bool = false
    @Published var reminderPreset: ShareReminderPreset = .none
    @Published var customReminderDate: Date = Date().addingTimeInterval(3600)

    @Published var inlineFolderOpen: Bool = false
    @Published var inlineFolderName: String = ""
    @Published var isCreatingFolder: Bool = false

    @Published var isSaving: Bool = false
    @Published var didSaveSuccess: Bool = false
    @Published var didSaveIsDuplicate: Bool = false
    @Published var savedTotalCopies: Int = 1
    @Published var errorMessage: String? = nil

    // Login state (shared with main Sherlink app via shared Keychain)
    @Published var loginStep: ShareLoginStep = .login
    @Published var loginEmail: String = ""
    @Published var loginPassword: String = ""
    @Published var loginPasswordVisible: Bool = false
    @Published var forgotEmail: String = ""
    @Published var apiBaseInput: String = ShareKeychainStore.defaultApiBaseUrl
    @Published var showServerConfig: Bool = false
    @Published var isLoggingIn: Bool = false
    @Published var isLoggingInWithGoogle: Bool = false
    @Published var isSendingReset: Bool = false
    @Published var loginErrorTitle: String? = nil
    @Published var loginEmailError: Bool = false
    @Published var loginPasswordError: Bool = false
    @Published var loginForgotError: Bool = false

    var presentationAnchorProvider: (() -> UIWindow?)?

    private var didUserEditTitle: Bool = false

    init() {
        let loaded = ShareKeychainStore.loadSession()
        self.session = loaded
        self.folders = ShareKeychainStore.loadCachedFolders(forUserId: loaded?.userId)
        self.userTags = ShareKeychainStore.loadCachedTags(forUserId: loaded?.userId)
        if let s = loaded {
            self.apiBaseInput = s.apiBaseUrl
        }
    }

    var mergedTagOptions: [String] {
        var seen = Set<String>()
        var result: [String] = []
        for raw in kQuickSaveTags + userTags.map(\.name) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let normalized = trimmed.hasPrefix("#") ? trimmed : "#\(trimmed)"
            let key = normalized.lowercased()
            if !seen.contains(key) {
                seen.insert(key)
                result.append(normalized)
            }
        }
        return result
    }

    var displayDomain: String {
        if sharedUrl.isEmpty { return ShareL10n.tr("กำลังอ่านลิงก์...", "Reading link...") }
        return ShareUrlExtractor.displayDomain(for: sharedUrl)
    }

    var resolvedThumbUrl: URL? {
        if let raw = previewData?.image_url, !raw.isEmpty, let url = URL(string: raw) {
            return url
        }
        if let first = previewData?.media_items?.first, !first.isEmpty, let url = URL(string: first) {
            return url
        }
        return nil
    }

    var platformInitial: String {
        let p = (previewData?.platform ?? ShareUrlExtractor.displayDomain(for: sharedUrl))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return String(p.prefix(1)).uppercased().isEmpty ? "L" : String(p.prefix(1)).uppercased()
    }

    func setExtractedShare(_ input: ExtractedShareInput) {
        self.sharedUrl = input.url
        if !input.fallbackTitle.isEmpty && !didUserEditTitle {
            self.titleText = input.fallbackTitle
        }
        if session != nil {
            Task { await loadInitialData() }
        }
    }

    func markTitleEdited() {
        didUserEditTitle = true
    }

    func toggleTag(_ tag: String) {
        let key = tag.lowercased()
        if let idx = selectedTags.firstIndex(where: { $0.lowercased() == key }) {
            selectedTags.remove(at: idx)
        } else {
            selectedTags.append(tag)
        }
    }

    func isTagSelected(_ tag: String) -> Bool {
        let key = tag.lowercased()
        return selectedTags.contains(where: { $0.lowercased() == key })
    }

    func loadInitialData() async {
        guard session != nil else { return }
        errorMessage = nil
        isLoadingPreview = !sharedUrl.isEmpty

        var firstErrorMessage: String? = nil

        async let foldersResult: Result<[ShareFolder], Error> = {
            do {
                return .success(try await ShareApiClient.shared.fetchFolders())
            } catch {
                return .failure(error)
            }
        }()
        async let tagsResult: Result<[ShareTag], Error> = {
            do {
                return .success(try await ShareApiClient.shared.fetchTags())
            } catch {
                return .failure(error)
            }
        }()

        let fetchedPreview: SharePreviewResponse?
        if !sharedUrl.isEmpty {
            async let previewResult: Result<SharePreviewResponse, Error> = {
                do {
                    return .success(try await ShareApiClient.shared.fetchPreview(url: sharedUrl))
                } catch {
                    return .failure(error)
                }
            }()
            let (fRes, tRes, pRes) = await (foldersResult, tagsResult, previewResult)
            if case .success(let fetchedFolders) = fRes {
                self.folders = fetchedFolders
            } else if case .failure(let err) = fRes {
                firstErrorMessage = firstErrorMessage ?? err.localizedDescription
            }
            if case .success(let fetchedTags) = tRes {
                self.userTags = fetchedTags
            } else if case .failure(let err) = tRes {
                firstErrorMessage = firstErrorMessage ?? err.localizedDescription
            }
            if case .success(let pv) = pRes {
                fetchedPreview = pv
            } else {
                fetchedPreview = nil
            }
        } else {
            let (fRes, tRes) = await (foldersResult, tagsResult)
            if case .success(let fetchedFolders) = fRes {
                self.folders = fetchedFolders
            } else if case .failure(let err) = fRes {
                firstErrorMessage = firstErrorMessage ?? err.localizedDescription
            }
            if case .success(let fetchedTags) = tRes {
                self.userTags = fetchedTags
            } else if case .failure(let err) = tRes {
                firstErrorMessage = firstErrorMessage ?? err.localizedDescription
            }
            fetchedPreview = nil
        }

        if let fetchedPreview {
            self.previewData = fetchedPreview
            if !didUserEditTitle && titleText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let candidate = ShareUrlExtractor.scrubGenericTitle(fetchedPreview.title ?? "")
                if !candidate.isEmpty {
                    self.titleText = candidate
                }
            }
        }
        isLoadingPreview = false

        // If key expired and auto-refresh cleared session, reflect logged-out state
        if ShareKeychainStore.loadSession() == nil {
            self.session = nil
            self.errorMessage = ShareL10n.tr("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง", "Session expired. Please sign in again.")
        } else if let firstErrorMessage, self.folders.isEmpty {
            self.errorMessage = firstErrorMessage
        }
    }

    func signIn() async {
        guard !isLoggingIn && !isLoggingInWithGoogle else { return }
        let email = loginEmail.trimmingCharacters(in: .whitespacesAndNewlines)
        let missingEmail = email.isEmpty
        let missingPassword = loginPassword.isEmpty
        guard !missingEmail && !missingPassword else {
            loginEmailError = missingEmail
            loginPasswordError = missingPassword
            loginErrorTitle = ShareL10n.tr("ข้อมูลเข้าสู่ระบบไม่ครบถ้วน", "Incomplete sign-in details")
            errorMessage = ShareL10n.tr("กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน\nก่อนดำเนินการต่อ", "Please enter both email and password\nbefore continuing")
            return
        }
        loginEmailError = false
        loginPasswordError = false
        loginErrorTitle = nil
        errorMessage = nil
        isLoggingIn = true
        do {
            let newSession = try await ShareApiClient.shared.login(
                email: email,
                password: loginPassword,
                apiBaseUrl: apiBaseInput
            )
            self.session = newSession
            self.loginPassword = ""
            await completeAuthAndSaveIfNeeded()
        } catch {
            self.loginEmailError = true
            self.loginPasswordError = true
            self.loginErrorTitle = ShareL10n.tr("เข้าสู่ระบบไม่สำเร็จ", "Sign-in failed")
            self.errorMessage = error.localizedDescription
        }
        isLoggingIn = false
    }

    func signInWithGoogle() async {
        guard !isLoggingIn && !isLoggingInWithGoogle else { return }
        loginEmailError = false
        loginPasswordError = false
        loginErrorTitle = nil
        errorMessage = nil
        isLoggingInWithGoogle = true
        let anchorProvider = presentationAnchorProvider ?? { nil }
        do {
            let newSession = try await ShareApiClient.shared.loginWithGoogle(
                apiBaseUrl: apiBaseInput,
                anchorProvider: anchorProvider
            )
            self.session = newSession
            self.loginPassword = ""
            await completeAuthAndSaveIfNeeded()
        } catch ShareApiError.oauthCancelled {
            // User dismissed Google sign-in sheet; stay on login sheet cleanly
        } catch {
            self.loginErrorTitle = ShareL10n.tr("เข้าสู่ระบบด้วย Google ไม่สำเร็จ", "Google sign-in failed")
            self.errorMessage = error.localizedDescription
        }
        isLoggingInWithGoogle = false
    }

    private func completeAuthAndSaveIfNeeded() async {
        let targetUrl = ShareUrlExtractor.cleanTrailingPunctuation(sharedUrl)
        guard !targetUrl.isEmpty else {
            await loadInitialData()
            return
        }

        let fetchedPreview = try? await ShareApiClient.shared.fetchPreview(url: targetUrl)
        if let fetchedPreview {
            self.previewData = fetchedPreview
            if !didUserEditTitle && titleText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let candidate = ShareUrlExtractor.scrubGenericTitle(fetchedPreview.title ?? "")
                if !candidate.isEmpty {
                    self.titleText = candidate
                }
            }
        }

        let cleanTitle = titleText.trimmingCharacters(in: .whitespacesAndNewlines)
        let payload = ShareItemCreatePayload(
            url: targetUrl,
            title: cleanTitle.isEmpty ? nil : cleanTitle,
            note: nil,
            folder_id: nil,
            tags: nil,
            status: "inbox",
            platform: fetchedPreview?.platform,
            content_type: fetchedPreview?.content_type,
            image_url: fetchedPreview?.image_url,
            thumbnail_url: fetchedPreview?.image_url,
            media_items: fetchedPreview?.media_items,
            embed_url: fetchedPreview?.embed_url,
            embed_type: fetchedPreview?.embed_type,
            reminder: nil
        )
        do {
            let resp = try await ShareApiClient.shared.saveItem(payload)
            let isDup = (resp.is_duplicate ?? resp.deduplicated) == true
            self.didSaveIsDuplicate = isDup
            self.savedTotalCopies = max(1, resp.total_copies ?? ((resp.duplicate_count ?? (isDup ? 1 : 0)) + 1))
            self.loginStep = .loginSuccess
        } catch {
            self.loginErrorTitle = ShareL10n.tr("บันทึกลิงก์ไม่สำเร็จ", "Failed to save link")
            self.errorMessage = error.localizedDescription
        }
    }

    func requestPasswordReset() async {
        guard !isSendingReset else { return }
        let targetEmail = forgotEmail.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !targetEmail.isEmpty else {
            loginForgotError = true
            loginErrorTitle = ShareL10n.tr("กรุณากรอกอีเมล", "Please enter your email")
            errorMessage = ShareL10n.tr("กรอกอีเมลที่ใช้ลงทะเบียนเพื่อรับลิงก์สำหรับตั้งรหัสผ่านใหม่", "Enter your registered email to receive a password reset link")
            return
        }
        loginForgotError = false
        loginErrorTitle = nil
        errorMessage = nil
        isSendingReset = true
        do {
            try await ShareApiClient.shared.sendPasswordResetEmail(email: targetEmail)
            loginStep = .forgotPasswordSent
        } catch {
            loginForgotError = true
            loginErrorTitle = ShareL10n.tr("ส่งลิงก์ตั้งรหัสผ่านไม่สำเร็จ", "Failed to send reset link")
            errorMessage = error.localizedDescription
        }
        isSendingReset = false
    }

    func signOut() {
        ShareKeychainStore.clearSession()
        self.session = nil
        self.folders = []
        self.userTags = []
        self.errorMessage = nil
    }

    func createFolderInline() async {
        let clean = inlineFolderName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        isCreatingFolder = true
        errorMessage = nil
        do {
            let created = try await ShareApiClient.shared.createFolder(name: clean)
            if !folders.contains(where: { $0.id == created.id }) {
                folders.insert(created, at: 0)
            }
            selectedFolderId = created.id
            inlineFolderName = ""
            inlineFolderOpen = false
        } catch {
            errorMessage = error.localizedDescription
        }
        isCreatingFolder = false
    }

    func saveLink(onComplete: @escaping () -> Void) async {
        let targetUrl = ShareUrlExtractor.cleanTrailingPunctuation(sharedUrl)
        guard !targetUrl.isEmpty else {
            errorMessage = ShareL10n.tr("ไม่พบลิงก์ที่แชร์เข้ามา", "No shared link found")
            return
        }
        isSaving = true
        errorMessage = nil

        let cleanTitle = titleText.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanNote = noteText.trimmingCharacters(in: .whitespacesAndNewlines)

        var allTags = selectedTags.map {
            $0.hasPrefix("#") ? String($0.dropFirst()) : $0
        }
        let extraTags = customTagText
            .split(whereSeparator: { $0 == "," || $0 == " " })
            .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
            .map { $0.hasPrefix("#") ? String($0.dropFirst()) : $0 }
            .filter { !$0.isEmpty }
        for t in extraTags where !allTags.contains(where: { $0.caseInsensitiveCompare(t) == .orderedSame }) {
            allTags.append(t)
        }

        var reminderPayload: ShareReminderPayload? = nil
        if let targetDate = reminderPreset.computeTargetDate(customDate: customReminderDate) {
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime]
            reminderPayload = ShareReminderPayload(
                schedule_type: "once",
                remind_at: iso.string(from: targetDate),
                timezone: TimeZone.current.identifier.isEmpty ? "Asia/Bangkok" : TimeZone.current.identifier,
                title_snapshot: cleanTitle.isEmpty ? nil : cleanTitle,
                is_enabled: true
            )
        }

        let payload = ShareItemCreatePayload(
            url: targetUrl,
            title: cleanTitle.isEmpty ? nil : cleanTitle,
            note: cleanNote.isEmpty ? nil : cleanNote,
            folder_id: selectedFolderId,
            tags: allTags.isEmpty ? nil : allTags,
            status: "inbox",
            platform: previewData?.platform,
            content_type: previewData?.content_type,
            image_url: previewData?.image_url,
            thumbnail_url: previewData?.image_url,
            media_items: previewData?.media_items,
            embed_url: previewData?.embed_url,
            embed_type: previewData?.embed_type,
            reminder: reminderPayload
        )

        do {
            let resp = try await ShareApiClient.shared.saveItem(payload)
            let isDup = (resp.is_duplicate ?? resp.deduplicated) == true
            didSaveIsDuplicate = isDup
            savedTotalCopies = max(1, resp.total_copies ?? ((resp.duplicate_count ?? (isDup ? 1 : 0)) + 1))
            didSaveSuccess = true
            isSaving = false
            try? await Task.sleep(nanoseconds: 650_000_000)
            onComplete()
        } catch {
            isSaving = false
            if case ShareApiError.notAuthenticated = error {
                self.session = nil
            }
            self.errorMessage = error.localizedDescription
        }
    }
}

struct ShareSheetView: View {
    @ObservedObject var vm: ShareSheetViewModel
    let onClose: () -> Void

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.36)
                .ignoresSafeArea()
                .onTapGesture {
                    onClose()
                }

            VStack(spacing: 0) {
                if vm.loginStep == .loginSuccess {
                    loginSuccessSheetView
                } else if vm.didSaveSuccess {
                    successBannerView
                } else if vm.session == nil {
                    loginFlowSheetView
                } else {
                    externalShareSheetView
                }
            }
            .background(SherlinkTheme.bgApp)
            .clipShape(TopRoundedShape(radius: 20))
            .shadow(color: Color.black.opacity(0.16), radius: 18, x: 0, y: -4)
        }
        .ignoresSafeArea(.container, edges: .bottom)
    }

    // MARK: - Figma 319:541 External Share Sheet

    private var externalShareSheetView: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Drag Handle
            HStack {
                Spacer()
                Capsule()
                    .fill(SherlinkTheme.borderCard)
                    .frame(width: 38, height: 4)
                Spacer()
            }
            .padding(.top, 10)

            // Header Row: "บันทึกลิงก์" + Clock Reminder + Close
            HStack(spacing: 8) {
                Text(ShareL10n.tr("บันทึกลิงก์", "Save Link"))
                    .font(.system(size: 18, weight: .bold))
                    .foregroundColor(SherlinkTheme.inkStrong)

                Spacer()

                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        vm.reminderMenuOpen.toggle()
                    }
                } label: {
                    Image(systemName: vm.reminderPreset == .none ? "clock" : "clock.fill")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundColor(vm.reminderPreset == .none ? SherlinkTheme.inkStrong : SherlinkTheme.accentText)
                        .frame(width: 40, height: 40)
                        .background(vm.reminderPreset == .none ? Color.clear : SherlinkTheme.soft)
                        .clipShape(Circle())
                }
                .accessibilityLabel(ShareL10n.tr("ตั้งเตือน", "Set reminder"))

                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(SherlinkTheme.inkSubtle)
                        .frame(width: 34, height: 34)
                }
                .accessibilityLabel(ShareL10n.tr("ปิด", "Close"))
            }

            if vm.reminderMenuOpen {
                reminderPickerStrip
            }

            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 12) {
                    // Link Preview Card (Figma 319:541)
                    HStack(alignment: .center, spacing: 12) {
                        ZStack {
                            SherlinkTheme.bgThumb
                            if let thumbUrl = vm.resolvedThumbUrl {
                                AsyncImage(url: thumbUrl) { phase in
                                    switch phase {
                                    case .success(let image):
                                        image
                                            .resizable()
                                            .scaledToFill()
                                    case .failure:
                                        Text(vm.platformInitial)
                                            .font(.system(size: 20, weight: .bold))
                                            .foregroundColor(SherlinkTheme.inkSecondary)
                                    default:
                                        ProgressView()
                                    }
                                }
                            } else if vm.isLoadingPreview {
                                ProgressView()
                            } else {
                                Text(vm.platformInitial)
                                    .font(.system(size: 20, weight: .bold))
                                    .foregroundColor(SherlinkTheme.inkSecondary)
                            }
                        }
                        .frame(width: 68, height: 68)
                        .clipShape(RoundedRectangle(cornerRadius: 8))

                        VStack(alignment: .leading, spacing: 4) {
                            TextField(
                                ShareL10n.tr("ชื่อโพสต์", "Post title"),
                                text: Binding(
                                    get: { vm.titleText },
                                    set: {
                                        vm.titleText = $0
                                        vm.markTitleEdited()
                                    }
                                )
                            )
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundColor(SherlinkTheme.inkStrong)

                            Text(vm.displayDomain)
                                .font(.system(size: 13))
                                .foregroundColor(SherlinkTheme.inkSubtle)
                                .lineLimit(1)
                        }
                    }
                    .padding(12)
                    .background(Color.white)
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(SherlinkTheme.borderCard, lineWidth: 1)
                    )

                    let existingItems = vm.previewData?.existing_items ?? []
                    let dupCount = max(vm.previewData?.existing_count ?? 0, existingItems.count)
                    if dupCount > 0 {
                        let firstMatch = existingItems.first
                        let matchedTitle = (firstMatch?.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        let matchedFolder = (firstMatch?.folder_name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        let folderLabel = matchedFolder.isEmpty ? ShareL10n.tr("รวมไว้ดูทีหลัง", "Watch Later") : matchedFolder
                        let summaryText = matchedTitle.isEmpty
                            ? ShareL10n.tr("พบในคลังแล้ว \(dupCount) รายการ — หากกดบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน", "Already saved \(dupCount) time(s) — saving again will create a separate item")
                            : ShareL10n.tr("พบในคลังแล้ว \(dupCount) รายการ (\(matchedTitle) · \(folderLabel)) — หากกดบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน", "Already saved \(dupCount) time(s) (\(matchedTitle) · \(folderLabel)) — saving again will create a separate item")
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Image(systemName: "exclamationmark.circle")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundColor(Color(hex: 0x92400E))
                                Text(ShareL10n.tr("ลิงก์นี้เคยบันทึกไว้แล้ว", "Link already saved"))
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundColor(Color(hex: 0x92400E))
                            }
                            Text(summaryText)
                                .font(.system(size: 12))
                                .foregroundColor(Color(hex: 0x78350F))
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(Color(hex: 0xFEF3C7))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(Color(hex: 0xF59E0B), lineWidth: 1)
                        )
                        .cornerRadius(10)
                    }

                    // Folders Row
                    VStack(alignment: .leading, spacing: 6) {
                        Text(ShareL10n.tr("โฟลเดอร์", "Folder"))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(SherlinkTheme.inkSecondary)

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                pillButton(
                                    title: ShareL10n.tr("ไม่ใส่โฟลเดอร์", "No folder"),
                                    isSelected: vm.selectedFolderId == nil,
                                    darkSelected: true
                                ) {
                                    vm.selectedFolderId = nil
                                }

                                ForEach(vm.folders) { folder in
                                    let active = vm.selectedFolderId == folder.id
                                    Button {
                                        vm.selectedFolderId = folder.id
                                    } label: {
                                        HStack(spacing: 5) {
                                            Image(systemName: "folder")
                                                .font(.system(size: 12, weight: .medium))
                                            let folderLabel = (folder.name == "ยังไม่จัดหมวด" || folder.name == "รวมไว้ดูทีหลัง") ? ShareL10n.tr("รวมไว้ดูทีหลัง", "Watch Later") : folder.name
                                            Text(folderLabel)
                                                .font(.system(size: 13, weight: active ? .bold : .medium))
                                        }
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .foregroundColor(active ? SherlinkTheme.accentText : SherlinkTheme.inkStrong)
                                        .background(active ? SherlinkTheme.soft : SherlinkTheme.bgChip)
                                        .overlay(
                                            Capsule().stroke(
                                                active ? SherlinkTheme.accent : Color.clear,
                                                lineWidth: 1
                                            )
                                        )
                                        .clipShape(Capsule())
                                    }
                                }

                                Button {
                                    withAnimation(.easeInOut(duration: 0.16)) {
                                        vm.inlineFolderOpen.toggle()
                                    }
                                } label: {
                                    Text(ShareL10n.tr("+ ใหม่", "+ New"))
                                        .font(.system(size: 13, weight: .semibold))
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .foregroundColor(SherlinkTheme.accentText)
                                        .background(vm.inlineFolderOpen ? SherlinkTheme.soft : Color.white)
                                        .overlay(
                                            Capsule().stroke(SherlinkTheme.softBorder, lineWidth: 1)
                                        )
                                        .clipShape(Capsule())
                                }
                            }
                            .padding(.vertical, 2)
                        }

                        if vm.inlineFolderOpen {
                            HStack(spacing: 8) {
                                TextField(ShareL10n.tr("ชื่อโฟลเดอร์ใหม่ เช่น คาเฟ่", "New folder name e.g. Cafes"), text: $vm.inlineFolderName)
                                    .font(.system(size: 14))
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 9)
                                    .background(SherlinkTheme.bgMuted)
                                    .cornerRadius(10)

                                Button {
                                    Task { await vm.createFolderInline() }
                                } label: {
                                    Text(vm.isCreatingFolder ? "..." : ShareL10n.tr("สร้าง", "Create"))
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundColor(.white)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 9)
                                        .background(SherlinkTheme.accent)
                                        .cornerRadius(10)
                                }
                                .disabled(vm.isCreatingFolder || vm.inlineFolderName.trimmingCharacters(in: .whitespaces).isEmpty)
                            }
                            .padding(.top, 4)
                        }
                    }

                    // Tags Row
                    VStack(alignment: .leading, spacing: 6) {
                        Text(ShareL10n.tr("แท็ก", "Tags"))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(SherlinkTheme.inkSecondary)

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(vm.mergedTagOptions, id: \.self) { tag in
                                    pillButton(
                                        title: tag,
                                        isSelected: vm.isTagSelected(tag),
                                        darkSelected: false
                                    ) {
                                        vm.toggleTag(tag)
                                    }
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }

                    // Note Input
                    TextField(ShareL10n.tr("เพิ่มโน้ต (ไม่บังคับ)", "Add note (optional)"), text: $vm.noteText)
                        .font(.system(size: 14))
                        .foregroundColor(SherlinkTheme.inkStrong)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 11)
                        .background(Color.white)
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(SherlinkTheme.borderCard, lineWidth: 1)
                        )

                    if let err = vm.errorMessage {
                        Text(err)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundColor(SherlinkTheme.accentText)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(SherlinkTheme.soft)
                            .cornerRadius(8)
                    }
                }
            }
            .frame(maxHeight: 360)

            // Primary Save Button
            Button {
                Task { await vm.saveLink(onComplete: onClose) }
            } label: {
                HStack(spacing: 8) {
                    if vm.isSaving {
                        ProgressView()
                            .progressViewStyle(CircularProgressViewStyle(tint: .white))
                    }
                    Text(vm.isSaving ? ShareL10n.tr("กำลังบันทึก...", "Saving...") : ShareL10n.tr("บันทึก", "Save"))
                        .font(.system(size: 16, weight: .bold))
                        .foregroundColor(.white)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(SherlinkTheme.accent)
                .opacity(vm.isSaving ? 0.65 : 1.0)
                .cornerRadius(12)
            }
            .disabled(vm.isSaving || vm.sharedUrl.isEmpty)

            // Account footer
            if let currentSession = vm.session {
                let accountLabel = currentSession.email.isEmpty ? currentSession.userId : currentSession.email
                HStack {
                    Text(ShareL10n.tr("บัญชี: \(accountLabel)", "Account: \(accountLabel)"))
                        .font(.system(size: 11))
                        .foregroundColor(SherlinkTheme.inkSubtle)
                        .lineLimit(1)
                    Spacer()
                    Button(ShareL10n.tr("สลับบัญชี", "Switch account")) {
                        vm.signOut()
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(SherlinkTheme.accentText)
                }
                .padding(.bottom, 16)
            }
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 10)
    }

    private var reminderPickerStrip: some View {
        VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(ShareReminderPreset.allCases) { preset in
                        pillButton(
                            title: preset.label,
                            isSelected: vm.reminderPreset == preset,
                            darkSelected: false
                        ) {
                            vm.reminderPreset = preset
                        }
                    }
                }
            }
            if vm.reminderPreset == .custom {
                DatePicker(
                    ShareL10n.tr("เวลาเตือน", "Reminder time"),
                    selection: $vm.customReminderDate,
                    in: Date()...,
                    displayedComponents: [.date, .hourAndMinute]
                )
                .datePickerStyle(.compact)
                .font(.system(size: 13))
                .environment(\.locale, Locale(identifier: ShareL10n.isEnglish ? "en_US" : "th_TH"))
            }
        }
        .padding(10)
        .background(SherlinkTheme.bgMuted)
        .cornerRadius(10)
    }

    // MARK: - Shared Login Sheet (SS1-SS7, synced with Main App Keychain)

    @ViewBuilder
    private var loginFlowSheetView: some View {
        switch vm.loginStep {
        case .login:
            loginSheetView
        case .forgotPassword:
            forgotPasswordSheetView
        case .forgotPasswordSent:
            forgotPasswordSentSheetView
        case .loginSuccess:
            loginSuccessSheetView
        }
    }

    private var shareLoginPreviewCard: some View {
        HStack(spacing: 12) {
            ZStack {
                SherlinkTheme.bgThumb
                if let thumbUrl = vm.resolvedThumbUrl {
                    AsyncImage(url: thumbUrl) { phase in
                        switch phase {
                        case .success(let image):
                            image.resizable().scaledToFill()
                        default:
                            Text(vm.platformInitial)
                                .font(.system(size: 16, weight: .bold))
                                .foregroundColor(SherlinkTheme.inkSecondary)
                        }
                    }
                } else {
                    Text(vm.platformInitial)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundColor(SherlinkTheme.inkSecondary)
                }
            }
            .frame(width: 44, height: 44)
            .clipShape(RoundedRectangle(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 2) {
                Text(vm.titleText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? vm.displayDomain : vm.titleText)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundColor(SherlinkTheme.inkStrong)
                    .lineLimit(1)
                Text(ShareL10n.tr("\(vm.displayDomain) · ลิงก์ที่แชร์", "\(vm.displayDomain) · Shared link"))
                    .font(.system(size: 12))
                    .foregroundColor(SherlinkTheme.inkSubtle)
                    .lineLimit(1)
            }
            Spacer()
        }
        .padding(10)
        .background(Color(hex: 0xF5F5F7))
        .cornerRadius(14)
    }

    @ViewBuilder
    private var loginErrorBannerView: some View {
        if let err = vm.errorMessage, !err.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                if let title = vm.loginErrorTitle, !title.isEmpty {
                    Text(title)
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundColor(SherlinkTheme.accentText)
                }
                Text(err)
                    .font(.system(size: 12.5))
                    .foregroundColor(SherlinkTheme.inkSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(SherlinkTheme.soft)
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(SherlinkTheme.softBorder, lineWidth: 1)
            )
            .cornerRadius(12)
        }
    }

    private var loginSheetView: some View {
        let authBusy = vm.isLoggingIn || vm.isLoggingInWithGoogle

        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Spacer()
                Capsule()
                    .fill(SherlinkTheme.borderCard)
                    .frame(width: 38, height: 4)
                Spacer()
            }
            .padding(.top, 10)

            HStack {
                Text(ShareL10n.tr("เข้าสู่ระบบ Sherlink", "Sign in to Sherlink"))
                    .font(.system(size: 20, weight: .bold))
                    .foregroundColor(SherlinkTheme.inkStrong)
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(SherlinkTheme.inkSubtle)
                        .frame(width: 34, height: 34)
                }
            }

            Text(ShareL10n.tr("กรุณาเข้าสู่ระบบเพื่อบันทึกลิงก์ที่แชร์\nลงในบัญชีของคุณ", "Please sign in to save the shared link\nto your account"))
                .font(.system(size: 13))
                .foregroundColor(SherlinkTheme.inkSecondary)

            loginErrorBannerView

            shareLoginPreviewCard

            Button {
                Task { await vm.signInWithGoogle() }
            } label: {
                HStack(spacing: 10) {
                    if vm.isLoggingInWithGoogle {
                        ProgressView()
                            .progressViewStyle(CircularProgressViewStyle(tint: SherlinkTheme.inkStrong))
                    } else {
                        GoogleLogoMark(size: 18)
                    }
                    Text(vm.isLoggingInWithGoogle ? ShareL10n.tr("กำลังเชื่อมต่อ Google...", "Connecting to Google...") : ShareL10n.tr("ดำเนินการต่อด้วย Google", "Continue with Google"))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(SherlinkTheme.inkStrong)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 46)
                .background(Color.white)
                .overlay(
                    Capsule()
                        .stroke(SherlinkTheme.borderCard, lineWidth: 1.2)
                )
                .opacity(authBusy && !vm.isLoggingInWithGoogle ? 0.6 : 1.0)
            }
            .disabled(authBusy)

            HStack(spacing: 10) {
                Rectangle()
                    .fill(SherlinkTheme.borderCard)
                    .frame(height: 1)
                Text(ShareL10n.tr("หรือเข้าสู่ระบบด้วยอีเมล", "or sign in with email"))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundColor(SherlinkTheme.inkSubtle)
                    .fixedSize()
                Rectangle()
                    .fill(SherlinkTheme.borderCard)
                    .frame(height: 1)
            }
            .padding(.vertical, 2)

            VStack(alignment: .leading, spacing: 6) {
                Text(ShareL10n.tr("อีเมล", "Email"))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundColor(SherlinkTheme.inkStrong)

                TextField("name@example.com", text: $vm.loginEmail)
                    .keyboardType(.emailAddress)
                    .autocapitalization(.none)
                    .disableAutocorrection(true)
                    .font(.system(size: 15))
                    .padding(.horizontal, 14)
                    .frame(height: 46)
                    .background(Color.white)
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(
                                vm.loginEmailError ? SherlinkTheme.accent : SherlinkTheme.borderCard,
                                lineWidth: vm.loginEmailError ? 1.4 : 1
                            )
                    )
                    .onChange(of: vm.loginEmail) { _ in
                        if vm.loginEmailError { vm.loginEmailError = false }
                    }
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(ShareL10n.tr("รหัสผ่าน", "Password"))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundColor(SherlinkTheme.inkStrong)

                HStack {
                    if vm.loginPasswordVisible {
                        TextField(ShareL10n.tr("กรอกรหัสผ่าน", "Enter password"), text: $vm.loginPassword)
                            .autocapitalization(.none)
                            .disableAutocorrection(true)
                    } else {
                        SecureField(ShareL10n.tr("กรอกรหัสผ่าน", "Enter password"), text: $vm.loginPassword)
                    }
                    Button {
                        vm.loginPasswordVisible.toggle()
                    } label: {
                        Image(systemName: vm.loginPasswordVisible ? "eye.slash" : "eye")
                            .font(.system(size: 16))
                            .foregroundColor(SherlinkTheme.inkSubtle)
                    }
                }
                .font(.system(size: 15))
                .padding(.horizontal, 14)
                .frame(height: 46)
                .background(Color.white)
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(
                            vm.loginPasswordError ? SherlinkTheme.accent : SherlinkTheme.borderCard,
                            lineWidth: vm.loginPasswordError ? 1.4 : 1
                        )
                )
                .onChange(of: vm.loginPassword) { _ in
                    if vm.loginPasswordError { vm.loginPasswordError = false }
                }
            }

            HStack {
                Spacer()
                Button {
                    vm.loginErrorTitle = nil
                    vm.errorMessage = nil
                    vm.loginForgotError = false
                    vm.forgotEmail = vm.loginEmail.trimmingCharacters(in: .whitespacesAndNewlines)
                    vm.loginStep = .forgotPassword
                } label: {
                    Text(ShareL10n.tr("ลืมรหัสผ่าน", "Forgot password"))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundColor(SherlinkTheme.inkSecondary)
                }
                .disabled(authBusy)
            }

            Button {
                Task { await vm.signIn() }
            } label: {
                Text(vm.isLoggingIn ? ShareL10n.tr("กำลังเข้าสู่ระบบและบันทึกลิงก์...", "Signing in and saving link...") : ShareL10n.tr("เข้าสู่ระบบและบันทึกลิงก์", "Sign in and save link"))
                    .font(.system(size: 15.5, weight: .bold))
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(SherlinkTheme.accent)
                    .opacity(authBusy ? 0.55 : 1.0)
                    .clipShape(Capsule())
            }
            .disabled(authBusy)

            Text(ShareL10n.tr("ระบบจะบันทึกลิงก์เมื่อเข้าสู่ระบบสำเร็จ", "Your link will be saved once signed in"))
                .font(.system(size: 11.5))
                .foregroundColor(SherlinkTheme.inkSubtle)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.bottom, 18)
        }
        .padding(.horizontal, 18)
    }

    private var forgotPasswordSheetView: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Spacer()
                Capsule()
                    .fill(SherlinkTheme.borderCard)
                    .frame(width: 38, height: 4)
                Spacer()
            }
            .padding(.top, 10)

            HStack {
                Text(ShareL10n.tr("ตั้งรหัสผ่านใหม่", "Reset password"))
                    .font(.system(size: 20, weight: .bold))
                    .foregroundColor(SherlinkTheme.inkStrong)
                Spacer()
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(SherlinkTheme.inkSubtle)
                        .frame(width: 34, height: 34)
                }
            }

            Text(ShareL10n.tr("กรอกอีเมลที่ใช้ลงทะเบียน\nเพื่อรับลิงก์สำหรับตั้งรหัสผ่านใหม่", "Enter your registered email\nto receive a password reset link"))
                .font(.system(size: 13))
                .foregroundColor(SherlinkTheme.inkSecondary)

            loginErrorBannerView

            VStack(alignment: .leading, spacing: 6) {
                Text(ShareL10n.tr("อีเมล", "Email"))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundColor(SherlinkTheme.inkStrong)

                TextField("name@example.com", text: $vm.forgotEmail)
                    .keyboardType(.emailAddress)
                    .autocapitalization(.none)
                    .disableAutocorrection(true)
                    .font(.system(size: 15))
                    .padding(.horizontal, 14)
                    .frame(height: 46)
                    .background(Color.white)
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(
                                vm.loginForgotError ? SherlinkTheme.accent : SherlinkTheme.borderCard,
                                lineWidth: vm.loginForgotError ? 1.4 : 1
                            )
                    )
            }

            Button {
                Task { await vm.requestPasswordReset() }
            } label: {
                Text(vm.isSendingReset ? ShareL10n.tr("กำลังส่งลิงก์...", "Sending link...") : ShareL10n.tr("ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่", "Send reset link"))
                    .font(.system(size: 15.5, weight: .bold))
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(SherlinkTheme.accent)
                    .opacity(vm.isSendingReset ? 0.55 : 1.0)
                    .clipShape(Capsule())
            }
            .disabled(vm.isSendingReset)
            .padding(.top, 4)

            Button {
                vm.loginErrorTitle = nil
                vm.errorMessage = nil
                vm.loginForgotError = false
                vm.loginStep = .login
            } label: {
                Text(ShareL10n.tr("กลับสู่หน้าเข้าสู่ระบบ", "Back to Sign In"))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundColor(SherlinkTheme.inkStrong)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(Color.white)
                    .overlay(
                        Capsule()
                            .stroke(SherlinkTheme.borderCard, lineWidth: 1)
                    )
            }
            .disabled(vm.isSendingReset)
            .padding(.bottom, 20)
        }
        .padding(.horizontal, 18)
    }

    private var forgotPasswordSentSheetView: some View {
        VStack(spacing: 12) {
            HStack {
                Spacer()
                Capsule()
                    .fill(SherlinkTheme.borderCard)
                    .frame(width: 38, height: 4)
                Spacer()
            }
            .padding(.top, 10)

            Image(systemName: "paperplane")
                .font(.system(size: 32, weight: .regular))
                .foregroundColor(SherlinkTheme.inkStrong)
                .padding(.top, 8)

            Text(ShareL10n.tr("ส่งลิงก์ตั้งรหัสผ่านแล้ว", "Reset link sent"))
                .font(.system(size: 20, weight: .bold))
                .foregroundColor(SherlinkTheme.inkStrong)

            Text(ShareL10n.tr("กรุณาตรวจสอบอีเมลและตั้งรหัสผ่านใหม่\nจากนั้นกลับมาเข้าสู่ระบบเพื่อบันทึกลิงก์", "Please check your email and reset your password,\nthen return to sign in and save your link"))
                .font(.system(size: 13.5))
                .foregroundColor(SherlinkTheme.inkSecondary)
                .multilineTextAlignment(.center)

            Text(vm.forgotEmail.trimmingCharacters(in: .whitespacesAndNewlines))
                .font(.system(size: 14, weight: .bold))
                .foregroundColor(SherlinkTheme.inkStrong)
                .padding(.bottom, 8)

            Button {
                vm.loginEmail = vm.forgotEmail.trimmingCharacters(in: .whitespacesAndNewlines)
                vm.loginErrorTitle = nil
                vm.errorMessage = nil
                vm.loginStep = .login
            } label: {
                Text(ShareL10n.tr("กลับสู่หน้าเข้าสู่ระบบ", "Back to Sign In"))
                    .font(.system(size: 15.5, weight: .bold))
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(SherlinkTheme.accent)
                    .clipShape(Capsule())
            }
            .padding(.bottom, 22)
        }
        .padding(.horizontal, 18)
    }

    private var loginSuccessSheetView: some View {
        VStack(spacing: 12) {
            HStack {
                Spacer()
                Capsule()
                    .fill(SherlinkTheme.borderCard)
                    .frame(width: 38, height: 4)
                Spacer()
            }
            .padding(.top, 10)

            ZStack {
                Circle()
                    .fill(Color(hex: 0xE8F5E9))
                    .frame(width: 52, height: 52)
                Image(systemName: "checkmark")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundColor(Color(hex: 0x2E7D32))
            }
            .padding(.top, 6)

            Text(vm.didSaveIsDuplicate ? ShareL10n.tr("บันทึกซ้ำเป็นรายการใหม่แล้ว", "Saved as a separate copy") : ShareL10n.tr("บันทึกลิงก์สำเร็จ", "Link saved"))
                .font(.system(size: 20, weight: .bold))
                .foregroundColor(SherlinkTheme.inkStrong)

            Text(vm.didSaveIsDuplicate
                ? ShareL10n.tr("สร้างรายการแยกใหม่ในคลังแล้ว (รวม \(vm.savedTotalCopies) รายการ)", "Created a separate copy in your library (\(vm.savedTotalCopies) total)")
                : ShareL10n.tr("คุณสามารถเปิดดูลิงก์ได้จากบัญชี Sherlink", "You can view this link in your Sherlink account"))
                .font(.system(size: 13.5))
                .foregroundColor(SherlinkTheme.inkSecondary)

            shareLoginPreviewCard
                .padding(.vertical, 4)

            Button {
                onClose()
            } label: {
                Text(ShareL10n.tr("เปิด Sherlink", "Open Sherlink"))
                    .font(.system(size: 15.5, weight: .bold))
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .frame(height: 48)
                    .background(SherlinkTheme.accent)
                    .clipShape(Capsule())
            }

            Button {
                onClose()
            } label: {
                Text(ShareL10n.tr("กลับไปยังแอปต้นทาง", "Return to source app"))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundColor(SherlinkTheme.inkStrong)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(Color.white)
                    .overlay(
                        Capsule()
                            .stroke(SherlinkTheme.borderCard, lineWidth: 1)
                    )
            }
            .padding(.bottom, 20)
        }
        .padding(.horizontal, 18)
    }

    // MARK: - Save Success State

    private var successBannerView: some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 46))
                .foregroundColor(SherlinkTheme.accent)
            Text(vm.didSaveIsDuplicate ? ShareL10n.tr("บันทึกซ้ำเป็นรายการใหม่แล้ว!", "Saved as a separate copy!") : ShareL10n.tr("บันทึกเข้า Sherlink แล้ว!", "Saved to Sherlink!"))
                .font(.system(size: 17, weight: .bold))
                .foregroundColor(SherlinkTheme.inkStrong)
            if vm.didSaveIsDuplicate {
                Text(ShareL10n.tr("สร้างรายการแยกใหม่ในคลังแล้ว (รวม \(vm.savedTotalCopies) รายการ)", "Created a separate copy in your library (\(vm.savedTotalCopies) total)"))
                    .font(.system(size: 13))
                    .foregroundColor(SherlinkTheme.inkSecondary)
            } else if !vm.displayDomain.isEmpty {
                Text(vm.displayDomain)
                    .font(.system(size: 13))
                    .foregroundColor(SherlinkTheme.inkSubtle)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 34)
        .padding(.bottom, 16)
    }

    // MARK: - Shared Pill Button Helper

    private func pillButton(
        title: String,
        isSelected: Bool,
        darkSelected: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let fg: Color = isSelected
            ? (darkSelected ? .white : SherlinkTheme.accentText)
            : SherlinkTheme.inkStrong
        let bg: Color = isSelected
            ? (darkSelected ? SherlinkTheme.chipDark : SherlinkTheme.soft)
            : SherlinkTheme.bgChip
        let border: Color = isSelected
            ? (darkSelected ? SherlinkTheme.chipDark : SherlinkTheme.accent)
            : Color.clear

        return Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: isSelected ? .bold : .medium))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .foregroundColor(fg)
                .background(bg)
                .overlay(Capsule().stroke(border, lineWidth: 1))
                .clipShape(Capsule())
        }
    }
}

private struct TopRoundedShape: Shape {
    let radius: CGFloat

    func path(in rect: CGRect) -> Path {
        let path = UIBezierPath(
            roundedRect: rect,
            byRoundingCorners: [.topLeft, .topRight],
            cornerRadii: CGSize(width: radius, height: radius)
        )
        return Path(path.cgPath)
    }
}

private struct GoogleLogoMark: View {
    let size: CGFloat

    var body: some View {
        Canvas { context, canvasSize in
            let w = canvasSize.width
            let h = canvasSize.height
            let center = CGPoint(x: w / 2, y: h / 2)
            let radius = min(w, h) * 0.41
            let strokeWidth = min(w, h) * 0.18

            func arcPath(startDeg: Double, endDeg: Double) -> Path {
                var p = Path()
                p.addArc(
                    center: center,
                    radius: radius,
                    startAngle: .degrees(startDeg),
                    endAngle: .degrees(endDeg),
                    clockwise: false
                )
                return p
            }

            // Red (top)
            context.stroke(
                arcPath(startDeg: 210, endDeg: 325),
                with: .color(Color(hex: 0xEA4335)),
                style: StrokeStyle(lineWidth: strokeWidth, lineCap: .butt)
            )
            // Yellow (left)
            context.stroke(
                arcPath(startDeg: 145, endDeg: 215),
                with: .color(Color(hex: 0xFBBC05)),
                style: StrokeStyle(lineWidth: strokeWidth, lineCap: .butt)
            )
            // Green (bottom)
            context.stroke(
                arcPath(startDeg: 40, endDeg: 150),
                with: .color(Color(hex: 0x34A853)),
                style: StrokeStyle(lineWidth: strokeWidth, lineCap: .butt)
            )
            // Blue (right)
            context.stroke(
                arcPath(startDeg: -5, endDeg: 45),
                with: .color(Color(hex: 0x4285F4)),
                style: StrokeStyle(lineWidth: strokeWidth, lineCap: .butt)
            )

            // Blue horizontal crossbar of 'G'
            let barHeight = strokeWidth
            let barRect = CGRect(
                x: center.x,
                y: center.y - barHeight / 2,
                width: radius + strokeWidth * 0.45,
                height: barHeight
            )
            context.fill(Path(barRect), with: .color(Color(hex: 0x4285F4)))
        }
        .frame(width: size, height: size)
    }
}
