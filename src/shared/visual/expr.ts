// A small, safe math-expression language for graphs. Parsed into a tree and evaluated by this code:
// nothing the AI writes is ever executed as JavaScript. Supports numbers, + - * / ^, unary minus,
// parentheses, the variable x, named parameters, constants pi and e, and a fixed set of functions.
export type Expr = { k: 'num'; v: number } | { k: 'var'; name: string } | { k: 'un'; op: '-'; a: Expr } | { k: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Expr; b: Expr } | { k: 'fn'; name: string; arg: Expr }

const FNS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  sign: Math.sign
}
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E }
// Own properties only: inherited names such as "constructor" or "toString" are never functions or constants here.
const isFn = (n: string) => Object.hasOwn(FNS, n)
const isConst = (n: string) => Object.hasOwn(CONSTS, n)

export class ExprError extends Error {}

export function parseExpr(src: string, allowedVars: string[]): Expr {
  if (src.length > 200) throw new ExprError('expression is longer than 200 characters')
  const toks = src.match(/\s*(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-zA-Z_][a-zA-Z0-9_]*|\*\*|[-+*/^(),])\s*/gy)
  if (!toks || toks.join('').replace(/\s/g, '') !== src.replace(/\s/g, '')) throw new ExprError(`cannot read “${src}”`)
  const t = toks.map((x) => x.trim())
  let i = 0
  const peek = () => t[i]
  const next = () => t[i++]
  const expect = (s: string) => {
    if (next() !== s) throw new ExprError(`expected “${s}” in “${src}”`)
  }
  // precedence: + - < * / < unary - < ^ (right-assoc) < atoms; implicit multiplication (2x, 3(x+1)) supported
  const atom = (): Expr => {
    const s = next()
    if (s === undefined) throw new ExprError(`unexpected end of “${src}”`)
    if (s === '(') {
      const e = sum()
      expect(')')
      return e
    }
    if (/^[\d.]/.test(s)) return { k: 'num', v: Number(s) }
    if (/^[a-zA-Z_]/.test(s)) {
      const name = s.toLowerCase() === 'pi' || s === 'e' ? s.toLowerCase() : s
      if (isFn(name) && peek() === '(') {
        next()
        const arg = sum()
        expect(')')
        return { k: 'fn', name, arg }
      }
      if (isConst(name)) return { k: 'num', v: CONSTS[name] }
      if (!allowedVars.includes(s) || isFn(s)) throw new ExprError(`unknown name “${s}” (allowed: ${[...allowedVars, 'pi', 'e', ...Object.keys(FNS)].join(', ')})`)
      return { k: 'var', name: s }
    }
    throw new ExprError(`unexpected “${s}” in “${src}”`)
  }
  const power = (): Expr => {
    const base = atom()
    if (peek() === '^' || peek() === '**') {
      next()
      return { k: 'bin', op: '^', a: base, b: unary() }
    }
    return base
  }
  const unary = (): Expr => {
    if (peek() === '-') {
      next()
      return { k: 'un', op: '-', a: unary() }
    }
    if (peek() === '+') next()
    return power()
  }
  const product = (): Expr => {
    let a = unary()
    for (;;) {
      const s = peek()
      if (s === '*' || s === '/') {
        next()
        a = { k: 'bin', op: s, a, b: unary() }
      } else if (s !== undefined && (s === '(' || /^[a-zA-Z_\d.]/.test(s))) a = { k: 'bin', op: '*', a, b: unary() }
      else return a
    }
  }
  const sum = (): Expr => {
    let a = product()
    while (peek() === '+' || peek() === '-') {
      const op = next() as '+' | '-'
      a = { k: 'bin', op, a, b: product() }
    }
    return a
  }
  const e = sum()
  if (i !== t.length) throw new ExprError(`unexpected “${t[i]}” in “${src}”`)
  return e
}

export function evalExpr(e: Expr, vars: Record<string, number>): number {
  switch (e.k) {
    case 'num':
      return e.v
    case 'var':
      return Object.hasOwn(vars, e.name) ? vars[e.name] : NaN
    case 'un':
      return -evalExpr(e.a, vars)
    case 'fn':
      return isFn(e.name) ? FNS[e.name](evalExpr(e.arg, vars)) : NaN
    case 'bin': {
      const a = evalExpr(e.a, vars)
      const b = evalExpr(e.b, vars)
      return e.op === '+' ? a + b : e.op === '-' ? a - b : e.op === '*' ? a * b : e.op === '/' ? a / b : Math.pow(a, b)
    }
  }
}

/** Compile once; returns NaN (not an exception) for points outside the domain, e.g. sqrt(-1) or 1/0. */
export function compile(src: string, vars: string[]): (v: Record<string, number>) => number {
  const tree = parseExpr(src, vars)
  return (v) => {
    const y = evalExpr(tree, v)
    return Number.isFinite(y) ? y : NaN
  }
}
