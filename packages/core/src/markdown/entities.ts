/**
 * HTML character references. The table covers HTML 4 plus common extras; in a
 * browser, any other HTML5 name is resolved by the parser itself (the name is
 * validated first, so nothing but a reference ever reaches it).
 */

const LATIN1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'

const GREEK_UPPER = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho _ Sigma Tau Upsilon Phi Chi Psi Omega'
const GREEK_LOWER = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'

const OTHER: Record<string, number | string> = {
  quot: 34, amp: 38, apos: 39, lt: 60, gt: 62, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732,
  thetasym: 977, upsih: 978, piv: 982, ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212,
  lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240,
  prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254, frasl: 8260, euro: 8364, image: 8465, weierp: 8472, real: 8476, trade: 8482,
  alefsym: 8501, larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, crarr: 8629, lArr: 8656, uArr: 8657, rArr: 8658, dArr: 8659, hArr: 8660,
  forall: 8704, part: 8706, exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713, ni: 8715, prod: 8719, sum: 8721, minus: 8722, lowast: 8727,
  radic: 8730, prop: 8733, infin: 8734, ang: 8736, and: 8743, or: 8744, cap: 8745, cup: 8746, int: 8747, there4: 8756, sim: 8764, cong: 8773, asymp: 8776,
  ne: 8800, equiv: 8801, le: 8804, ge: 8805, sub: 8834, sup: 8835, nsub: 8836, sube: 8838, supe: 8839, oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901,
  lceil: 8968, rceil: 8969, lfloor: 8970, rfloor: 8971, lang: 10216, rang: 10217, loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830,
  check: 10003, cross: 10007, star: 9734, starf: 9733, Dcaron: 270, dcaron: 271, HilbertSpace: 8459, DifferentialD: 8518, ClockwiseContourIntegral: 8754,
  ngE: '\u2267\u0338', colon: 58, comma: 44, period: 46, excl: 33, quest: 63, num: 35, dollar: 36, percnt: 37,
  lpar: 40, rpar: 41, ast: 42, plus: 43, sol: 47, semi: 59, equals: 61, commat: 64, lsqb: 91, bsol: 92, rsqb: 93, Hat: 94, lowbar: 95, grave: 96,
  lcub: 123, verbar: 124, vert: 124, rcub: 125, Tab: 9, NewLine: 10, half: 189, frac13: 8531, frac23: 8532, rightarrow: 8594, leftarrow: 8592,
}

let table: Map<string, string> | null = null
function getTable(): Map<string, string> {
  if (table) return table
  table = new Map()
  LATIN1.split(' ').forEach((n, i) => table!.set(n, String.fromCodePoint(160 + i)))
  GREEK_UPPER.split(' ').forEach((n, i) => n !== '_' && table!.set(n, String.fromCodePoint(913 + i)))
  GREEK_LOWER.split(' ').forEach((n, i) => table!.set(n, String.fromCodePoint(945 + i)))
  for (const [k, v] of Object.entries(OTHER)) table.set(k, typeof v === 'number' ? String.fromCodePoint(v) : v)
  return table
}

let probe: HTMLTextAreaElement | null = null

/** Decode one `&…;` reference; unknown names come back unchanged. */
export function decodeEntity(ref: string): string {
  const body = ref.slice(1, -1)
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD'
    return String.fromCodePoint(code)
  }
  const known = getTable().get(body)
  if (known !== undefined) return known
  if (typeof document !== 'undefined' && /^[A-Za-z][A-Za-z0-9]{1,31}$/.test(body)) {
    probe ??= document.createElement('textarea')
    probe.innerHTML = `&${body};`
    const v = probe.value
    if (v !== `&${body};`) {
      getTable().set(body, v)
      return v
    }
  }
  return ref
}
