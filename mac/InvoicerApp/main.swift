import AppKit
import Foundation
import PDFKit
import UniformTypeIdentifiers
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var previewWindows: [NSWindow] = []
    private var previewUrls: [ObjectIdentifier: URL] = [:]
    private var previewData: [ObjectIdentifier: (data: Data, filename: String)] = [:]
    private var serverProcess: Process?
    private var baseURL: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenus()
        setupWindow()
        startServer()
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            proc.terminate()
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func setupMenus() {
        let mainMenu = NSMenu()

        // App menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "O aplikaci Invoicer", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Skrýt Invoicer", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Ukončit Invoicer", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // Edit menu (enables Cmd+C/V/X/A/Z inside WKWebView inputs)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Úpravy")
        editMenu.addItem(withTitle: "Zpět", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Znovu", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Vyjmout", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Kopírovat", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Vložit", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Vybrat vše", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // View menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "Zobrazení")
        viewMenu.addItem(withTitle: "Obnovit", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Zpět", action: #selector(goBack), keyEquivalent: "[")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Zavřít okno", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        viewMenuItem.submenu = viewMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func reloadPage() {
        webView?.reload()
    }

    @objc private func goBack() {
        if webView?.canGoBack == true {
            webView.goBack()
        }
    }

    private func setupWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1280, height: 840)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Invoicer"
        window.minSize = NSSize(width: 900, height: 620)
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(red: 23/255, green: 23/255, blue: 23/255, alpha: 1)
        window.center()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: rect, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func findNodeBinary() -> String? {
        var candidates: [String] = []
        if let res = Bundle.main.resourcePath {
            candidates.append((res as NSString).appendingPathComponent("runtime/node"))
        }
        candidates.append("/opt/homebrew/bin/node")
        candidates.append("/usr/local/bin/node")

        let fm = FileManager.default
        let nvmBase = (NSHomeDirectory() as NSString).appendingPathComponent(".nvm/versions/node")
        if let versions = try? fm.contentsOfDirectory(atPath: nvmBase) {
            for v in versions.sorted().reversed() {
                candidates.append(((nvmBase as NSString).appendingPathComponent(v) as NSString).appendingPathComponent("bin/node"))
            }
        }
        for path in candidates {
            if fm.isExecutableFile(atPath: path) {
                return path
            }
        }
        return nil
    }

    private func startServer() {
        guard let nodePath = findNodeBinary() else {
            showError("Node.js nebyl nalezen. Nainstalujte prosím Node.js 22+ (např. z nodejs.org nebo přes Homebrew: brew install node).")
            return
        }
        guard let resPath = Bundle.main.resourcePath else {
            showError("Chybí prostředky aplikace (Resources).")
            return
        }
        let appDir = (resPath as NSString).appendingPathComponent("app")
        let entry = (appDir as NSString).appendingPathComponent("desktop.mjs")
        guard FileManager.default.fileExists(atPath: entry) else {
            showError("Chybí spouštěcí soubor serveru: \(entry)")
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = ["--optimize-for-size", "--max-old-space-size=96", entry]
        proc.currentDirectoryURL = URL(fileURLWithPath: appDir)

        var env = ProcessInfo.processInfo.environment
        env["NODE_ENV"] = "production"
        env["INVOICER_DESKTOP"] = "1"
        env["INVOICER_PORT"] = "0"
        let home = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/Invoicer")
        env["INVOICER_HOME"] = home
        proc.environment = env

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        proc.standardOutput = stdoutPipe
        proc.standardError = stderrPipe

        stdoutPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            for line in text.split(separator: "\n") {
                if line.hasPrefix("INVOICER_READY ") {
                    let urlStr = String(line.dropFirst("INVOICER_READY ".count)).trimmingCharacters(in: .whitespacesAndNewlines)
                    if let url = URL(string: urlStr) {
                        DispatchQueue.main.async {
                            self?.baseURL = url
                            self?.webView.load(URLRequest(url: url))
                        }
                    }
                    stdoutPipe.fileHandleForReading.readabilityHandler = nil
                }
            }
        }

        proc.terminationHandler = { [weak self] p in
            if p.terminationStatus != 0 && self?.baseURL == nil {
                let errData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
                let errText = String(data: errData, encoding: .utf8) ?? ""
                DispatchQueue.main.async {
                    self?.showError("Server Invoiceru se nepodařilo spustit.\n\n\(errText)")
                }
            }
        }

        do {
            try proc.run()
            self.serverProcess = proc
        } catch {
            showError("Nepodařilo se spustit server: \(error.localizedDescription)")
        }
    }

    private func showError(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Chyba spuštění Invoiceru"
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.addButton(withTitle: "Ukončit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: - WKUIDelegate (file upload & new window links)

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    private func openPdfWindow(url: URL, configuration: WKWebViewConfiguration) {
        let rect = NSRect(x: 0, y: 0, width: 860, height: 980)
        let previewWin = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        previewWin.title = "Náhled PDF"
        previewWin.appearance = NSAppearance(named: .darkAqua)
        previewWin.backgroundColor = NSColor(red: 23/255, green: 23/255, blue: 23/255, alpha: 1)
        previewWin.center()
        previewWin.isReleasedWhenClosed = false

        let container = NSView(frame: rect)
        container.autoresizingMask = [.width, .height]

        let barHeight: CGFloat = 44
        let bar = NSView(frame: NSRect(x: 0, y: rect.height - barHeight, width: rect.width, height: barHeight))
        bar.autoresizingMask = [.width, .minYMargin]
        bar.wantsLayer = true
        bar.layer?.backgroundColor = NSColor(red: 23/255, green: 23/255, blue: 23/255, alpha: 1).cgColor

        let saveBtn = NSButton(title: "Uložit PDF…", target: self, action: #selector(handleSavePdfButton(_:)))
        saveBtn.bezelStyle = .rounded
        saveBtn.frame = NSRect(x: 14, y: 8, width: 110, height: 28)
        saveBtn.tag = Int(bitPattern: ObjectIdentifier(previewWin))

        let openPreviewBtn = NSButton(title: "Otevřít v Náhledu", target: self, action: #selector(handleOpenInPreviewButton(_:)))
        openPreviewBtn.bezelStyle = .rounded
        openPreviewBtn.frame = NSRect(x: 132, y: 8, width: 145, height: 28)
        openPreviewBtn.tag = Int(bitPattern: ObjectIdentifier(previewWin))

        bar.addSubview(saveBtn)
        bar.addSubview(openPreviewBtn)

        let previewView = PDFView(frame: NSRect(x: 0, y: 0, width: rect.width, height: rect.height - barHeight))
        previewView.autoresizingMask = [.width, .height]
        previewView.autoScales = true
        previewView.backgroundColor = NSColor(red: 23/255, green: 23/255, blue: 23/255, alpha: 1)

        container.addSubview(previewView)
        container.addSubview(bar)
        previewWin.contentView = container
        previewWin.makeKeyAndOrderFront(nil)

        let winId = ObjectIdentifier(previewWin)
        previewWindows.append(previewWin)
        previewUrls[winId] = url
        NotificationCenter.default.addObserver(
            forName: NSWindow.willCloseNotification,
            object: previewWin,
            queue: .main
        ) { [weak self, weak previewWin] _ in
            guard let self = self, let win = previewWin else { return }
            let id = ObjectIdentifier(win)
            self.previewUrls.removeValue(forKey: id)
            self.previewData.removeValue(forKey: id)
            self.previewWindows.removeAll { $0 === win }
            win.contentView = nil
        }
        fetchPdfData(from: url) { [weak self, weak previewView] data, suggested in
            guard let data = data else { return }
            self?.previewData[winId] = (data, suggested)
            previewView?.document = PDFDocument(data: data)
        }
    }

    private func fetchPdfData(from url: URL, completion: @escaping (Data?, String) -> Void) {
        let comps = url.pathComponents
        let invoiceNum = comps.count >= 3 ? comps[comps.count - 2] : "faktura"
        let suggested = "\(invoiceNum).pdf"
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
            var req = URLRequest(url: url)
            let headerFields = HTTPCookie.requestHeaderFields(with: cookies)
            for (k, v) in headerFields {
                req.setValue(v, forHTTPHeaderField: k)
            }
            URLSession.shared.dataTask(with: req) { data, _, _ in
                DispatchQueue.main.async {
                    completion(data, suggested)
                }
            }.resume()
        }
    }

    @objc private func handleSavePdfButton(_ sender: NSButton) {
        guard let win = sender.window else { return }
        let id = ObjectIdentifier(win)
        let save = { (data: Data, suggested: String) in
            let panel = NSSavePanel()
            panel.nameFieldStringValue = suggested
            panel.allowedContentTypes = [.pdf]
            panel.beginSheetModal(for: win) { result in
                if result == .OK, let dest = panel.url {
                    try? data.write(to: dest)
                }
            }
        }
        if let cached = previewData[id] {
            save(cached.data, cached.filename)
            return
        }
        guard let url = previewUrls[id] else { return }
        fetchPdfData(from: url) { data, suggested in
            guard let data = data else { return }
            save(data, suggested)
        }
    }

    @objc private func handleOpenInPreviewButton(_ sender: NSButton) {
        guard let win = sender.window else { return }
        let id = ObjectIdentifier(win)
        let openFile = { (data: Data, suggested: String) in
            let tmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(suggested)
            do {
                try data.write(to: tmp)
                NSWorkspace.shared.open(tmp)
            } catch {
                // ignore write failure
            }
        }
        if let cached = previewData[id] {
            openFile(cached.data, cached.filename)
            return
        }
        guard let url = previewUrls[id] else { return }
        fetchPdfData(from: url) { data, suggested in
            guard let data = data else { return }
            openFile(data, suggested)
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        openPdfWindow(url: url, configuration: configuration)
        return nil
    }

    // MARK: - WKNavigationDelegate & WKDownloadDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if webView === self.webView,
           navigationAction.navigationType == .linkActivated,
           let url = navigationAction.request.url,
           url.path.hasSuffix("/pdf") {
            openPdfWindow(url: url, configuration: webView.configuration)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disp = http.value(forHTTPHeaderField: "Content-Disposition"),
           disp.lowercased().contains("attachment") {
            decisionHandler(.download)
            return
        }
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let hostWin = previewWindows.last ?? window!
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: hostWin) { result in
            completionHandler(result == .OK ? panel.url : nil)
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
