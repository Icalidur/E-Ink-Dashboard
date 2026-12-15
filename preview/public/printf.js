// A small C printf: %[flags][width][.precision][length](d|i|u|f|s|c|x|X|%)
// Enough for what ESPHome display lambdas pass to snprintf / it.printf.
// Length modifiers (hh, h, l, ll, z, j, t, L) are accepted and ignored;
// any other conversion is an error rather than a silently wrong string.

const SPEC = /%([-0 +#]*)(\d+|\*)?(?:\.(\d+|\*))?(hh|h|ll|l|z|j|t|L)?([A-Za-z%])/g;

export function formatPrintf(fmt, args = []) {
  let i = 0;
  return String(fmt).replace(SPEC, (match, flags, width, precision, length, conv) => {
    if (conv === '%') return '%';
    if (width === '*') width = String(args[i++]);
    if (precision === '*') precision = String(args[i++]);
    const arg = args[i++];
    let s;
    switch (conv) {
      case 'd':
      case 'i':
      case 'u':
        s = String(Math.trunc(Number(arg)));
        break;
      case 'f':
      case 'F':
        s = Number(arg).toFixed(precision === undefined ? 6 : Number(precision));
        break;
      case 'x':
        s = (Math.trunc(Number(arg)) >>> 0).toString(16);
        break;
      case 'X':
        s = (Math.trunc(Number(arg)) >>> 0).toString(16).toUpperCase();
        break;
      case 'c':
        s = typeof arg === 'number' ? String.fromCharCode(arg) : String(arg).charAt(0);
        break;
      case 's':
        s = String(arg);
        if (precision !== undefined) s = s.slice(0, Number(precision));
        break;
      default:
        throw new Error(`printf conversion ${match} is not supported by the preview`);
    }
    if (flags.includes('+') && /[dif]/i.test(conv) && Number(arg) >= 0) s = '+' + s;
    const w = Number(width ?? 0);
    if (s.length >= w) return s;
    if (flags.includes('-')) return s.padEnd(w, ' ');
    if (flags.includes('0') && conv !== 's' && conv !== 'c') {
      const sign = /^[+-]/.test(s) ? s[0] : '';
      return sign + s.slice(sign.length).padStart(w - sign.length, '0');
    }
    return s.padStart(w, ' ');
  });
}
