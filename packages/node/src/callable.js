// A class that also works called without `new`, as Node's function-style constructors do (net.Server(),
// http.Agent()): the same class, prototype and statics, so instanceof still holds.
export const callable = (Class) => new Proxy(Class, { apply: (target, _, args) => new target(...args) })
