import AppKit
import Foundation

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var serverProcess: Process?
    private var baseURL: URL?

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenus()
        startServer()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openInBrowser()
        return false
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        let openItem = NSMenuItem(title: "Otevřít v prohlížeči", action: #selector(openInBrowser), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)

        let dataItem = NSMenuItem(title: "Otevřít složku s daty", action: #selector(openDataFolder), keyEquivalent: "")
        dataItem.target = self
        menu.addItem(dataItem)
        return menu
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            proc.terminate()
            proc.waitUntilExit()
        }
    }

    private func setupMenus() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)

        let appMenu = NSMenu()
        let openItem = NSMenuItem(title: "Otevřít v prohlížeči", action: #selector(openInBrowser), keyEquivalent: "o")
        openItem.target = self
        appMenu.addItem(openItem)

        let dataItem = NSMenuItem(title: "Otevřít složku s daty", action: #selector(openDataFolder), keyEquivalent: "")
        dataItem.target = self
        appMenu.addItem(dataItem)

        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Ukončit Invoicer", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        NSApp.mainMenu = mainMenu
    }

    @objc private func openInBrowser() {
        guard let url = baseURL else { return }
        NSWorkspace.shared.open(url)
    }

    @objc private func openDataFolder() {
        let home = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/Invoicer")
        try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
        NSWorkspace.shared.open(URL(fileURLWithPath: home))
    }

    private func findNodeBinary() -> String? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let resPath = Bundle.main.resourcePath {
            candidates.append((resPath as NSString).appendingPathComponent("runtime/node"))
        }
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ])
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
                            NSWorkspace.shared.open(url)
                        }
                    }
                    stdoutPipe.fileHandleForReading.readabilityHandler = nil
                }
            }
        }

        proc.terminationHandler = { [weak self] process in
            let errData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
            let errText = String(data: errData, encoding: .utf8) ?? ""
            DispatchQueue.main.async {
                if process.terminationStatus != 0 && self?.baseURL == nil {
                    self?.showError("Lokální server Invoicer se neočekávaně ukončil (kód \(process.terminationStatus)).\n\n\(errText)")
                }
            }
        }

        do {
            try proc.run()
            serverProcess = proc
        } catch {
            showError("Nepodařilo se spustit server: \(error.localizedDescription)")
        }
    }

    private func showError(_ message: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Invoicer nelze spustit"
        alert.informativeText = message
        alert.addButton(withTitle: "Ukončit")
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
