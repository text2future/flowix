import AppKit
import WebKit

final class SmokeResult: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let output = message.body as? String else { return }
        print(output)
        exit(0)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let resultHandler = SmokeResult()
config.userContentController.add(resultHandler, name: "smokeResult")
config.userContentController.addUserScript(WKUserScript(source: """
const publishSmokeResult = () => {
  if (document.documentElement.dataset.smokeDone !== 'true') return;
  const result = document.getElementById('smoke-result');
  if (result) window.webkit.messageHandlers.smokeResult.postMessage(result.outerHTML);
};
new MutationObserver(publishSmokeResult).observe(document.documentElement, {
  attributes: true, attributeFilter: ['data-smoke-done'],
});
publishSmokeResult();
""", injectionTime: .atDocumentEnd, forMainFrameOnly: true))
let bounds = NSRect(x: 0, y: 0, width: 1100, height: 720)
let web = WKWebView(frame: bounds, configuration: config)
let window = NSWindow(contentRect: bounds, styleMask: [.titled], backing: .buffered, defer: false)
window.title = "Flowix WebKit smoke test"
window.contentView = web
window.orderBack(nil)

let arguments = CommandLine.arguments
let seconds = (Double(arguments[2]) ?? 0) / 1000
web.load(URLRequest(url: URL(string: arguments[1])!))
DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
    FileHandle.standardError.write(Data("WebKit smoke timed out waiting for results\n".utf8))
    exit(1)
}
app.run()
