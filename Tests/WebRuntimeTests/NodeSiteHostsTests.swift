import Testing
@testable import WebRuntime

struct NodeSiteHostsTests {
  @Test @MainActor func aMemoryWarningStopsTheSitesNobodyIsUsingLongestIdleFirst() {
    let now = ContinuousClock.now
    let site = { (port: Int, idle: Int, answering: Bool) in
      NodeIdleSite(port: port, lastRequest: now - .seconds(idle), answering: answering)
    }
    let sites = [site(5173, 400, false), site(5174, 5, false), site(5175, 90, true), site(5176, 60, false), site(5187, 2, false)]
    // Idle 30 s or more, not answering, and not the site asked last.
    #expect(NodeSiteHosts.sitesToStop(sites, critical: false, now: now) == [5173, 5176])
    // Critical: any idle site but the one asked last.
    #expect(NodeSiteHosts.sitesToStop(sites, critical: true, now: now) == [5173, 5176, 5174])
    // The only site, or the one asked last, always stays.
    #expect(NodeSiteHosts.sitesToStop([site(5182, 600, false)], critical: true, now: now).isEmpty)
  }
}
