import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import {
  normalizeAcademicMathDelimiters,
  sanitizeLatexFormula,
} from './latexSanitizer.ts';

test('sanitizeLatexFormula repairs bare Greek Dirac kets, unbalanced \\left/\\right, and unclosed braces', () => {
  assert.equal(sanitizeLatexFormula('| Psi\\rangle'), '| \\Psi\\rangle');
  assert.equal(sanitizeLatexFormula('\\langle Phi |'), '\\langle \\Phi |');

  const unbalancedLeft = '2\\sqrt{\\pi}\\left(\\frac{\\Gamma(2/3)}{\\Gamma(1/6)}';
  const repairedLeft = sanitizeLatexFormula(unbalancedLeft);
  assert.match(repairedLeft, /\\right\.$/);
  // Verify KaTeX renders it with throwOnError: true without throwing!
  const rendered = katex.renderToString(repairedLeft, { throwOnError: true, strict: false });
  assert.ok(rendered.includes('katex'));
});

test('normalizeAcademicMathDelimiters wraps bare LaTeX formulas even when string already contains $...$ math', () => {
  const mixed =
    '对于全息纠缠熵 $S_A$，其面积系数正比于 2\\sqrt{\\pi}\\left(\\frac{\\Gamma(2/3)}{\\Gamma(1/6)}\\right)^{3} 并满足全息界。';
  const normalized = normalizeAcademicMathDelimiters(mixed);
  assert.ok(normalized.includes('$S_A$'));
  assert.ok(
    normalized.includes('$2\\sqrt{\\pi}\\left(\\frac{\\Gamma(2/3)}{\\Gamma(1/6)}\\right)^{3}$'),
    `Unexpected normalized output: ${normalized}`
  );
});
