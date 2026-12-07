import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import {
  normalizeAcademicMathDelimiters,
  sanitizeLatexFormula,
} from '../src/utils/latexSanitizer.ts';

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

test('normalizeAcademicMathDelimiters leaves snake_case identifiers, code spans, and URLs intact', () => {
  const prose =
    '未检测到有效的 `GEMINI_API_KEY`（或在服务端配置 GEMINI_API_KEY），降级为 deterministic_fallback；参考 [链接](https://arxiv.org/abs/hep_th_01) 与 S_A、g_{\\mu\\nu}。';
  const normalized = normalizeAcademicMathDelimiters(prose);
  assert.ok(normalized.includes('`GEMINI_API_KEY`'));
  assert.ok(normalized.includes('配置 GEMINI_API_KEY）'));
  assert.ok(normalized.includes('deterministic_fallback'));
  assert.ok(normalized.includes('[链接](https://arxiv.org/abs/hep_th_01)'));
  assert.ok(normalized.includes('$S_A$'));
  assert.ok(normalized.includes('$g_{\\mu\\nu}$'));
  assert.ok(!normalized.includes('$GEMINI'));
});
