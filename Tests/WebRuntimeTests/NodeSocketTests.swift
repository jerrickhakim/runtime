import Testing
@testable import WebRuntime

struct NodeSocketTests {
  @Test func nextsOwnSocketsAreAnsweredHereAndTheProjectsGoToItsServer() {
    #expect(NodeSocket.isNextOwn("/_next/webpack-hmr?id=abc"))
    #expect(NodeSocket.isNextOwn("/_next/hmr"))
    #expect(NodeSocket.isNextOwn("/docs/_next/webpack-hmr"))
    #expect(!NodeSocket.isNextOwn("/api/ws"))
    #expect(!NodeSocket.isNextOwn("/socket?room=_next"))
  }
}
