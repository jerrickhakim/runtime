export default async (require, time) => {
  const restApply = (fn) => (self, ...args) => fn.apply(self, args)
  const callBind = (fn) => Function.prototype.call.bind(fn)
  const s = '/app/src/components/deeply/nested/file7.module.css'
  const out = {}
  for (const [name, u] of [['restApply', restApply], ['callBind', callBind], ['restApply', restApply], ['callBind', callBind]]) {
    const charCodeAt = u(String.prototype.charCodeAt), slice = u(String.prototype.slice), lastIndexOf = u(String.prototype.lastIndexOf)
    const r = await time('', 20000, () => { let h = 0; for (let i = 0; i < s.length; i++) h += charCodeAt(s, i); return h + slice(s, 1, 5).length + lastIndexOf(s, '/') })
    ;(out[name] ??= []).push(r)
  }
  out.direct = await time('', 20000, () => { let h = 0; for (let i = 0; i < s.length; i++) h += s.charCodeAt(i); return h + s.slice(1, 5).length + s.lastIndexOf('/') })
  const path = require('path')
  out.join = await time('', 20000, (i) => path.join('/app/src', 'components', `file${i & 7}.tsx`))
  out.relative = await time('', 20000, (i) => path.relative('/app/src/a/b', `/app/lib/c${i & 7}`))
  return out
}
