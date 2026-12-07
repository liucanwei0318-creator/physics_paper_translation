const BARE_GREEK_NAMES =
  'Alpha|Beta|Gamma|Delta|Epsilon|Zeta|Eta|Theta|Iota|Kappa|Lambda|Mu|Nu|Xi|Pi|Rho|Sigma|Tau|Upsilon|Phi|Chi|Psi|Omega|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega';

/**
 * Repairs common LLM LaTeX syntax glitches before KaTeX rendering:
 * 1. Strips accidental outer $$ or $ delimiters
 * 2. Fixes unescaped Greek letters inside Dirac kets/bras (e.g. "| Psi\rangle" -> "|\Psi\rangle")
 * 3. Balances unmatched \left / \right delimiters and unclosed braces
 */
export function sanitizeLatexFormula(rawLatex: string): string {
  if (!rawLatex) return '';
  let cleaned = rawLatex
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\$|\$$/g, '')
    .trim();

  if (!cleaned) return '';

  cleaned = cleaned
    .replace(
      new RegExp(`(\\|\\s*)(${BARE_GREEK_NAMES})(\\s*\\\\rangle)`, 'g'),
      '$1\\$2$3'
    )
    .replace(
      new RegExp(`(\\\\langle\\s*)(${BARE_GREEK_NAMES})(\\s*\\|)`, 'g'),
      '$1\\$2$3'
    );

  // Balance \left and \right delimiters
  const leftMatches = cleaned.match(/\\left(?![a-zA-Z])/g) || [];
  const rightMatches = cleaned.match(/\\right(?![a-zA-Z])/g) || [];
  if (leftMatches.length > rightMatches.length) {
    cleaned = `${cleaned}${' \\right.'.repeat(leftMatches.length - rightMatches.length)}`;
  } else if (rightMatches.length > leftMatches.length) {
    cleaned = `${'\\left. '.repeat(rightMatches.length - leftMatches.length)}${cleaned}`;
  }

  // Balance unclosed curly braces (ignoring escaped \{ and \})
  let braceDepth = 0;
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '\\') {
      i++;
      continue;
    }
    if (cleaned[i] === '{') braceDepth++;
    else if (cleaned[i] === '}' && braceDepth > 0) braceDepth--;
  }
  if (braceDepth > 0) {
    cleaned = `${cleaned}${'}'.repeat(braceDepth)}`;
  }

  return cleaned;
}

const HAS_BARE_LATEX_REGEX =
  /\\(?:frac|sqrt|sum|int|prod|partial|nabla|infty|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|mathrm|mathcal|mathbb|mathbf|mathfrak|hat|bar|tilde|vec|dot|ln|log|exp|sin|cos|tan|det|Tr|tr|langle|rangle|left|right|cdot|times|otimes|oplus|dagger|hbar|ell|le|ge|neq|equiv|approx|sim|propto|to|rightarrow|Rightarrow)\b|(?<![A-Za-z0-9_])[A-Za-z0-9)\]}]+[_^]\{[^{}]+\}|(?<![A-Za-z0-9_])[A-Za-z)\]}][_^][A-Za-z0-9]{1,2}(?![A-Za-z0-9_])/;

const BARE_LATEX_SUB_OR_SUP = `(?:[_^](?:\\{(?:[^{}]|\\{[^{}]*\\})*\\}|[A-Za-z0-9]{1,2}(?![A-Za-z0-9_])))`;

const BARE_LATEX_SINGLE_ATOM = `(?:[0-9]+\\s*)?(?:\\\\(?:left|right)[(\\[\\{|.]\\s*)?(?:\\\\[a-zA-Z]+(?:\\{(?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*\\})*(?:\\([A-Za-z0-9\\\\_{}^+\\-/*.,\\s]+\\))?${BARE_LATEX_SUB_OR_SUP}*|(?<![A-Za-z0-9_])[A-Za-z)\\]}]${BARE_LATEX_SUB_OR_SUP}+)(?:\\s*\\\\right[)\\]\\}|.])?${BARE_LATEX_SUB_OR_SUP}*`;

const BARE_LATEX_ATOM_CHAIN = `(?:${BARE_LATEX_SINGLE_ATOM}\\s*)+`;

const BARE_LATEX_EXPR_REGEX = new RegExp(
  `(${BARE_LATEX_ATOM_CHAIN}(?:[=+\\-*/<>≈≡∼·]\\s*(?:${BARE_LATEX_ATOM_CHAIN}|[0-9A-Za-z()\\[\\]/.,]+\\s*))*)`,
  'g'
);

function isLikelyCodeIdentifier(expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.includes('\\') || trimmed.includes('{')) return false;
  // Reject snake_case / UPPER_SNAKE_CASE identifiers (e.g. GEMINI_API_KEY, server_usage_ledger)
  if (/(?:[A-Za-z0-9]{2,}_|_[A-Za-z0-9]{3,}|_[A-Za-z0-9]+_)/.test(trimmed)) {
    return true;
  }
  return false;
}

function wrapBareLatexInPlainSegment(segment: string): string {
  if (!segment) return '';
  const trimmed = segment.trim();
  if (!trimmed || !HAS_BARE_LATEX_REGEX.test(trimmed) || isLikelyCodeIdentifier(trimmed)) {
    return segment;
  }

  if (!/[\u4e00-\u9fa5]/.test(trimmed) && !/\[[^\]]+\]\(https?:/.test(trimmed) && trimmed.length <= 180) {
    const leadingWs = segment.match(/^\s*/)?.[0] || '';
    const trailingWs = segment.match(/\s*$/)?.[0] || '';
    return `${leadingWs}$${sanitizeLatexFormula(trimmed)}$${trailingWs}`;
  }

  return segment.replace(BARE_LATEX_EXPR_REGEX, (match) => {
    if (!HAS_BARE_LATEX_REGEX.test(match) || isLikelyCodeIdentifier(match)) return match;
    const leadWs = match.match(/^\s*/)?.[0] || '';
    const trailWs = match.match(/\s*$/)?.[0] || '';
    return `${leadWs}$${sanitizeLatexFormula(match.trim())}$${trailWs}`;
  });
}

/**
 * Normalizes academic text that may contain bare LaTeX commands (even alongside existing $...$ math)
 * as well as \[...\] and \(...\) delimiters, while preserving code spans and URLs.
 */
export function normalizeAcademicMathDelimiters(raw: string): string {
  if (!raw) return '';
  const converted = raw
    .replace(/\\\[([\s\S]+?)\\\]/g, '$$$$$1$$$$')
    .replace(/\\\(([\s\S]+?)\\\)/g, '$$$1$$');

  const protectedSegmentRegex =
    /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\])+\$|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)<>]+)/g;
  const parts = converted.split(protectedSegmentRegex);

  const joined = parts
    .map((part, idx) => {
      if (idx % 2 === 1) {
        return part;
      }
      return wrapBareLatexInPlainSegment(part);
    })
    .join('');

  // Merge accidentally adjacent inline math blocks "$a$$b$" (where neither side is display "$$") into "$a b$"
  return joined.replace(/(?<!\$)\$([^$\n]+)\$\$([^$\n]+)\$(?!\$)/g, (_m, a: string, b: string) => {
    return `$${sanitizeLatexFormula(`${a} ${b}`)}$`;
  });
}
