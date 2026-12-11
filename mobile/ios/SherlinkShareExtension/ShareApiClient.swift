import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

enum ShareApiError: LocalizedError {
    case notAuthenticated
    case invalidUrl
    case oauthCancelled
    case serverError(statusCode: Int, message: String)
    case decodingFailed

    var errorDescription: String? {
        switch self {
        case .notAuthenticated:
            return ShareL10n.tr("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่", "Session expired. Please sign in again.")
        case .invalidUrl:
            return ShareL10n.tr("URL ของเซิร์ฟเวอร์หรือลิงก์ไม่ถูกต้อง", "Invalid server URL or link")
        case .oauthCancelled:
            return ShareL10n.tr("ยกเลิกการเข้าสู่ระบบด้วย Google", "Google sign-in cancelled")
        case .serverError(_, let message):
            return message
        case .decodingFailed:
            return ShareL10n.tr("ไม่สามารถอ่านข้อมูลจากเซิร์ฟเวอร์ได้", "Unable to read server response")
        }
    }
}

private struct ApiDetailErrorBody: Decodable {
    let detail: String?
    let message: String?
    let error_description: String?
    let msg: String?
    let error: String?
}

private struct RefreshRequestBody: Encodable {
    let refresh_token: String
}

private struct LoginRequestBody: Encodable {
    let email: String
    let password: String
}

private struct PkceExchangeRequestBody: Encodable {
    let auth_code: String
    let code_verifier: String
}

private struct PreviewRequestBody: Encodable {
    let url: String
    let force_refresh: Bool
}

private struct FolderCreateRequestBody: Encodable {
    let name: String
}

@MainActor
private final class OAuthWebAuthCoordinator: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let anchorProvider: () -> UIWindow?
    private var authSession: ASWebAuthenticationSession?

    init(anchorProvider: @escaping () -> UIWindow?) {
        self.anchorProvider = anchorProvider
        super.init()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = anchorProvider() {
            return window
        }
        return ASPresentationAnchor()
    }

    func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            var resumed = false
            let session = ASWebAuthenticationSession(
                url: url,
                callbackURLScheme: callbackScheme
            ) { [weak self] callbackURL, error in
                guard !resumed else { return }
                resumed = true
                self?.authSession = nil

                if let error {
                    let nsErr = error as NSError
                    if nsErr.domain == ASWebAuthenticationSessionErrorDomain,
                       nsErr.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                        continuation.resume(throwing: ShareApiError.oauthCancelled)
                    } else {
                        continuation.resume(throwing: error)
                    }
                    return
                }
                guard let callbackURL else {
                    continuation.resume(throwing: ShareApiError.oauthCancelled)
                    return
                }
                continuation.resume(returning: callbackURL)
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.authSession = session
            if !session.start() {
                resumed = true
                self.authSession = nil
                continuation.resume(
                    throwing: ShareApiError.serverError(
                        statusCode: -1,
                        message: ShareL10n.tr("ไม่สามารถเปิดหน้าต่างเข้าสู่ระบบ Google ได้", "Unable to open Google sign-in window")
                    )
                )
            }
        }
    }
}

actor ShareApiClient {
    static let shared = ShareApiClient()

    private let urlSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 25
        cfg.timeoutIntervalForResource = 35
        return URLSession(configuration: cfg)
    }()

    private var refreshTask: Task<ShareAuthSession, Error>?

    func login(email: String, password: String, apiBaseUrl: String) async throws -> ShareAuthSession {
        let base = ShareKeychainStore.normalizeApiBaseUrl(apiBaseUrl)
        guard let endpoint = URL(string: "\(base)/api/auth/login") else {
            throw ShareApiError.invalidUrl
        }
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(
            LoginRequestBody(
                email: email.trimmingCharacters(in: .whitespacesAndNewlines),
                password: password
            )
        )

        let (data, response) = try await urlSession.data(for: req)
        try validateHttpResponse(response, data: data)

        guard let authResp = try? JSONDecoder().decode(ShareAuthTokenResponse.self, from: data) else {
            throw ShareApiError.decodingFailed
        }
        let expiresAt = authResp.expires_in.map { Int(Date().timeIntervalSince1970) + $0 }
        let session = ShareAuthSession(
            accessToken: authResp.access_token,
            refreshToken: authResp.refresh_token,
            email: authResp.user.email,
            userId: authResp.user.id,
            displayName: authResp.user.display_name,
            expiresAt: expiresAt,
            apiBaseUrl: base
        )
        ShareKeychainStore.saveCustomApiBaseUrl(base)
        ShareKeychainStore.saveSession(session)
        return session
    }

    func sendPasswordResetEmail(email: String) async throws {
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEmail.isEmpty else {
            throw ShareApiError.serverError(statusCode: 400, message: ShareL10n.tr("กรุณาระบุอีเมล", "Please enter your email"))
        }
        let supabaseUrl = ShareKeychainStore.supabaseUrl
        guard let endpoint = URL(string: "\(supabaseUrl)/auth/v1/recover") else {
            throw ShareApiError.invalidUrl
        }
        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(ShareKeychainStore.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.httpBody = try JSONEncoder().encode(["email": cleanEmail])

        let (data, response) = try await urlSession.data(for: req)
        try validateHttpResponse(response, data: data)
    }

    func loginWithGoogle(
        apiBaseUrl: String,
        anchorProvider: @escaping @MainActor () -> UIWindow?
    ) async throws -> ShareAuthSession {
        let base = ShareKeychainStore.normalizeApiBaseUrl(apiBaseUrl)
        let verifier = try Self.generatePkceVerifier()
        let challenge = Self.sha256Base64Url(verifier)
        let supabaseUrl = ShareKeychainStore.supabaseUrl

        var comps = URLComponents(string: "\(supabaseUrl)/auth/v1/authorize")
        comps?.queryItems = [
            URLQueryItem(name: "provider", value: "google"),
            URLQueryItem(name: "redirect_to", value: ShareKeychainStore.oauthRedirectUri),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
        ]
        guard let authUrl = comps?.url else {
            throw ShareApiError.invalidUrl
        }

        let callbackUrl = try await MainActor.run { () -> Task<URL, Error> in
            let coordinator = OAuthWebAuthCoordinator(anchorProvider: anchorProvider)
            return Task { @MainActor in
                try await coordinator.authenticate(
                    url: authUrl,
                    callbackScheme: ShareKeychainStore.oauthCallbackScheme
                )
            }
        }.value

        let params = Self.parseOAuthCallbackParams(url: callbackUrl)
        if let errMsg = params["error_description"] ?? params["error"], !errMsg.isEmpty {
            throw ShareApiError.serverError(
                statusCode: 400,
                message: ShareL10n.tr("เข้าสู่ระบบด้วย Google ไม่สำเร็จ: \(errMsg)", "Google sign-in failed: \(errMsg)")
            )
        }

        if let code = params["code"], !code.isEmpty {
            return try await exchangeSupabasePkceCode(code: code, verifier: verifier, apiBaseUrl: base)
        }

        if let accessToken = params["access_token"], !accessToken.isEmpty {
            let refreshToken = params["refresh_token"] ?? ""
            let expiresIn = params["expires_in"].flatMap { Int($0) }
            return try await completeSupabaseTokenLogin(
                accessToken: accessToken,
                refreshToken: refreshToken,
                expiresIn: expiresIn,
                apiBaseUrl: base
            )
        }

        throw ShareApiError.serverError(
            statusCode: 400,
            message: ShareL10n.tr("ไม่พบ Token หรือ Code จากหน้าต่าง Google กรุณาลองใหม่อีกครั้ง", "Token or Code not found from Google window. Please try again.")
        )
    }

    private func exchangeSupabasePkceCode(
        code: String,
        verifier: String,
        apiBaseUrl: String
    ) async throws -> ShareAuthSession {
        let supabaseUrl = ShareKeychainStore.supabaseUrl
        guard let endpoint = URL(string: "\(supabaseUrl)/auth/v1/token?grant_type=pkce") else {
            throw ShareApiError.invalidUrl
        }

        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue(ShareKeychainStore.supabaseAnonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(
            PkceExchangeRequestBody(auth_code: code, code_verifier: verifier)
        )

        let (data, response) = try await urlSession.data(for: req)
        try validateHttpResponse(response, data: data)

        guard let tokenResp = try? JSONDecoder().decode(SupabaseTokenResponse.self, from: data),
              !tokenResp.access_token.isEmpty else {
            throw ShareApiError.decodingFailed
        }

        let claims = ShareJwtHelper.decodeClaims(from: tokenResp.access_token)
        let userId = (tokenResp.user?.id.isEmpty == false ? tokenResp.user?.id : nil) ?? claims.sub
        let email = (tokenResp.user?.email?.isEmpty == false ? tokenResp.user?.email : nil) ?? claims.email
        let displayName = tokenResp.user?.user_metadata?.display_name
            ?? tokenResp.user?.user_metadata?.full_name
            ?? tokenResp.user?.user_metadata?.name
            ?? claims.displayName
            ?? (email.split(separator: "@").first.map(String.init))
        let expiresAt = tokenResp.expires_at
            ?? tokenResp.expires_in.map { Int(Date().timeIntervalSince1970) + $0 }

        let session = ShareAuthSession(
            accessToken: tokenResp.access_token,
            refreshToken: tokenResp.refresh_token ?? "",
            email: email,
            userId: userId,
            displayName: displayName,
            expiresAt: expiresAt,
            apiBaseUrl: apiBaseUrl
        )
        ShareKeychainStore.saveCustomApiBaseUrl(apiBaseUrl)
        ShareKeychainStore.saveSession(session)
        return session
    }

    private func completeSupabaseTokenLogin(
        accessToken: String,
        refreshToken: String,
        expiresIn: Int?,
        apiBaseUrl: String
    ) async throws -> ShareAuthSession {
        let claims = ShareJwtHelper.decodeClaims(from: accessToken)
        var userId = claims.sub
        var email = claims.email
        var displayName = claims.displayName

        if let userUrl = URL(string: "\(ShareKeychainStore.supabaseUrl)/auth/v1/user") {
            var req = URLRequest(url: userUrl)
            req.httpMethod = "GET"
            req.setValue(ShareKeychainStore.supabaseAnonKey, forHTTPHeaderField: "apikey")
            req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
            if let (data, resp) = try? await urlSession.data(for: req),
               let http = resp as? HTTPURLResponse,
               (200...299).contains(http.statusCode),
               let authUser = try? JSONDecoder().decode(SupabaseAuthUser.self, from: data) {
                if !authUser.id.isEmpty { userId = authUser.id }
                if let e = authUser.email, !e.isEmpty { email = e }
                displayName = authUser.user_metadata?.display_name
                    ?? authUser.user_metadata?.full_name
                    ?? authUser.user_metadata?.name
                    ?? displayName
            }
        }

        let expiresAt = expiresIn.map { Int(Date().timeIntervalSince1970) + $0 }
        let session = ShareAuthSession(
            accessToken: accessToken,
            refreshToken: refreshToken,
            email: email,
            userId: userId,
            displayName: displayName,
            expiresAt: expiresAt,
            apiBaseUrl: apiBaseUrl
        )
        ShareKeychainStore.saveCustomApiBaseUrl(apiBaseUrl)
        ShareKeychainStore.saveSession(session)
        return session
    }

    func fetchPreview(url targetUrl: String) async throws -> SharePreviewResponse {
        let body = try JSONEncoder().encode(PreviewRequestBody(url: targetUrl, force_refresh: false))
        return try await authorizedRequest(path: "/api/preview", method: "POST", body: body)
    }

    func fetchFolders() async throws -> [ShareFolder] {
        let resp: ShareFoldersListResponse = try await authorizedRequest(path: "/api/folders", method: "GET")
        ShareKeychainStore.saveCachedFolders(resp.folders)
        return resp.folders
    }

    func createFolder(name: String) async throws -> ShareFolder {
        let body = try JSONEncoder().encode(FolderCreateRequestBody(name: name))
        let folder: ShareFolder = try await authorizedRequest(path: "/api/folders", method: "POST", body: body)
        let uid = ShareKeychainStore.loadSession()?.userId
        var current = ShareKeychainStore.loadCachedFolders(forUserId: uid)
        if !current.contains(where: { $0.id == folder.id }) {
            current.insert(folder, at: 0)
            ShareKeychainStore.saveCachedFolders(current, userId: uid)
        }
        return folder
    }

    func fetchTags() async throws -> [ShareTag] {
        let resp: ShareTagsListResponse = try await authorizedRequest(path: "/api/tags", method: "GET")
        ShareKeychainStore.saveCachedTags(resp.tags)
        return resp.tags
    }

    func saveItem(_ payload: ShareItemCreatePayload) async throws -> ShareItemCreateResponse {
        let body = try JSONEncoder().encode(payload)
        return try await authorizedRequest(path: "/api/items", method: "POST", body: body)
    }

    // MARK: - Authorized Request + Single-Flight Refresh

    private func authorizedRequest<T: Decodable>(
        path: String,
        method: String,
        body: Data? = nil,
        allowRefresh: Bool = true
    ) async throws -> T {
        guard let session = ShareKeychainStore.loadSession() else {
            throw ShareApiError.notAuthenticated
        }
        let base = ShareKeychainStore.normalizeApiBaseUrl(session.apiBaseUrl)
        guard let url = URL(string: "\(base)\(path)") else {
            throw ShareApiError.invalidUrl
        }

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = body
        }

        let (data, response) = try await urlSession.data(for: req)
        if let http = response as? HTTPURLResponse, http.statusCode == 401, allowRefresh {
            _ = try await refreshSessionCoalesced()
            return try await authorizedRequest(path: path, method: method, body: body, allowRefresh: false)
        }

        try validateHttpResponse(response, data: data)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw ShareApiError.decodingFailed
        }
    }

    private func refreshSessionCoalesced() async throws -> ShareAuthSession {
        if let activeTask = refreshTask {
            return try await activeTask.value
        }
        let task = Task<ShareAuthSession, Error> {
            defer { refreshTask = nil }
            guard let existing = ShareKeychainStore.loadSession(), !existing.refreshToken.isEmpty else {
                throw ShareApiError.notAuthenticated
            }
            let base = ShareKeychainStore.normalizeApiBaseUrl(existing.apiBaseUrl)
            guard let url = URL(string: "\(base)/api/auth/refresh") else {
                throw ShareApiError.invalidUrl
            }
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(RefreshRequestBody(refresh_token: existing.refreshToken))

            let (data, response) = try await urlSession.data(for: req)
            if let http = response as? HTTPURLResponse, http.statusCode == 401 || http.statusCode == 403 {
                // Re-read Shared Keychain in case main app already rotated the refresh token
                if let latest = ShareKeychainStore.loadSession(),
                   !latest.accessToken.isEmpty,
                   latest.refreshToken != existing.refreshToken {
                    return latest
                }
                ShareKeychainStore.clearSession()
                throw ShareApiError.notAuthenticated
            }
            try validateHttpResponse(response, data: data)

            guard let authResp = try? JSONDecoder().decode(ShareAuthTokenResponse.self, from: data) else {
                throw ShareApiError.decodingFailed
            }
            let expiresAt = authResp.expires_in.map { Int(Date().timeIntervalSince1970) + $0 }
            let updated = ShareAuthSession(
                accessToken: authResp.access_token,
                refreshToken: authResp.refresh_token,
                email: authResp.user.email,
                userId: authResp.user.id,
                displayName: authResp.user.display_name ?? existing.displayName,
                expiresAt: expiresAt,
                apiBaseUrl: base
            )
            ShareKeychainStore.saveSession(updated)
            return updated
        }
        refreshTask = task
        return try await task.value
    }

    private func validateHttpResponse(_ response: URLResponse, data: Data) throws {
        guard let http = response as? HTTPURLResponse else {
            throw ShareApiError.serverError(statusCode: -1, message: ShareL10n.tr("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้", "Unable to connect to server"))
        }
        guard (200...299).contains(http.statusCode) else {
            let parsed = try? JSONDecoder().decode(ApiDetailErrorBody.self, from: data)
            let rawMsg = parsed?.detail
                ?? parsed?.message
                ?? parsed?.error_description
                ?? parsed?.msg
                ?? parsed?.error
                ?? String(data: data, encoding: .utf8)
                ?? ""
            let clean = rawMsg.trimmingCharacters(in: .whitespacesAndNewlines)
            let fallback = http.statusCode == 401
                ? ShareL10n.tr("อีเมลหรือรหัสผ่านไม่ถูกต้อง หรือเซสชันหมดอายุ", "Incorrect email/password or session expired")
                : ShareL10n.tr("เกิดข้อผิดพลาดจากเซิร์ฟเวอร์ (\(http.statusCode))", "Server error (\(http.statusCode))")
            throw ShareApiError.serverError(statusCode: http.statusCode, message: clean.isEmpty ? fallback : clean)
        }
    }

    // MARK: - PKCE & OAuth URL Helpers

    private static func generatePkceVerifier() throws -> String {
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        var bytes = [UInt8](repeating: 0, count: 64)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        guard status == errSecSuccess else {
            throw ShareApiError.serverError(
                statusCode: -1,
                message: ShareL10n.tr("ไม่สามารถสร้างรหัสความปลอดภัย PKCE ได้", "Unable to generate PKCE security code")
            )
        }
        return String(bytes.map { chars[Int($0) % chars.count] })
    }

    private static func sha256Base64Url(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        let base64 = Data(digest).base64EncodedString()
        return base64
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func parseOAuthCallbackParams(url: URL) -> [String: String] {
        var out: [String: String] = [:]
        if let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            if let items = comps.queryItems {
                for item in items where !item.name.isEmpty {
                    out[item.name] = item.value ?? ""
                }
            }
            if let fragment = comps.fragment, !fragment.isEmpty {
                for pair in fragment.split(separator: "&") {
                    let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                    guard let rawKey = parts.first else { continue }
                    let rawVal = parts.count > 1 ? String(parts[1]) : ""
                    let key = String(rawKey).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String(rawKey)
                    let val = rawVal.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? rawVal
                    if !key.isEmpty {
                        out[key] = val
                    }
                }
            }
        }
        return out
    }
}
