/**
 * One example's run on the runtime, as /bench/runtime times it: `startMS` boots the runtime and hands the
 * files over, then `npm install`, `npm run dev` until its server is ready, and the first page's load in a frame.
 * `totalMS` is all four. `editReloadMS`, from saving an edit to the frame's reload, is only for apps that rebuild
 * on a save (not plain Node servers).
 */
export type BenchResult = {
  side: 'runtime'
  example: string
  ok: boolean
  error?: string
  phases: { startMS?: number; installMS?: number; devReadyMS?: number; firstPageMS?: number; totalMS?: number; editReloadMS?: number }
  /** Our side: packages the installer took from the browser's cache rather than the registry. */
  packagesFromCache?: number
}
