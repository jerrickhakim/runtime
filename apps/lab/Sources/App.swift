import UIKit

@main final class App: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: "Runtime Lab", sessionRole: session.role)
    configuration.delegateClass = LabScene.self
    return configuration
  }
}

final class LabScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  let lab = Lab()
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let controller = UIViewController()
    controller.view = lab.surface
    controller.view.backgroundColor = .systemBackground
    let window = UIWindow(windowScene: scene)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    self.window = window
    UIApplication.shared.isIdleTimerDisabled = true
    Task { await lab.start() }
  }
}
