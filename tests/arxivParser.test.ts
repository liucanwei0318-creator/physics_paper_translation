import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeFigureMarker,
  extractDoiFromQuery,
  extractMetadataFromArxivHtml,
  extractStructuredTextFromAr5ivHtml,
  normalizeExtractedPdfText,
  normalizeArxivIdentifier,
  parseFigureMarkersFromText,
} from '../src/utils/arxivParser.ts';

test('extractDoiFromQuery extracts clean DOI from raw strings, URLs, and citation text', () => {
  assert.equal(extractDoiFromQuery('10.1002/cplx.20171'), '10.1002/cplx.20171');
  assert.equal(
    extractDoiFromQuery('https://doi.org/10.1103/PhysRevLett.104.170602.'),
    '10.1103/PhysRevLett.104.170602'
  );
  assert.equal(
    extractDoiFromQuery('DOI: 10.1088/1751-8113/40/31/R01; published 2007'),
    '10.1088/1751-8113/40/31/R01'
  );
  assert.equal(extractDoiFromQuery('hep-th/0603001'), null);
  assert.equal(extractDoiFromQuery('Potential Landscape in Stochastic Dynamics'), null);
});

test('normalizeExtractedPdfText repairs legacy APS/Wiley symbol encodings and line-break hyphenation', () => {
  const rawLegacyPrl = [
    'The stochastic differential equa-',
    'tion intro-\nduced in Eq. ð1Þ reads',
    'fðxÞ ¼ −∇UðxÞ þ gðxÞξðtÞ,',
    'which describes a non-\nequilibrium Brownian partic-\nles system with ﬁnite ﬂuctuations.',
  ].join(' ');

  const cleaned = normalizeExtractedPdfText(rawLegacyPrl);

  assert.ok(cleaned.includes('equation'), `Expected "equation" in: ${cleaned}`);
  assert.ok(cleaned.includes('introduced'), `Expected "introduced" in: ${cleaned}`);
  assert.ok(cleaned.includes('Eq. (1)'), `Expected "Eq. (1)" in: ${cleaned}`);
  assert.ok(
    cleaned.includes('f(x) = −∇U(x) + g(x)ξ(t)'),
    `Expected restored equation symbols in: ${cleaned}`
  );
  assert.ok(
    cleaned.includes('non-equilibrium'),
    `Expected preserved compound hyphen "non-equilibrium" in: ${cleaned}`
  );
  assert.ok(cleaned.includes('particles'), `Expected "particles" in: ${cleaned}`);
  assert.ok(
    cleaned.includes('finite fluctuations'),
    `Expected expanded ligatures "finite fluctuations" in: ${cleaned}`
  );
});

test('normalizeArxivIdentifier strips version suffix and prefix', () => {
  assert.equal(normalizeArxivIdentifier('arXiv:2405.12345v2'), '2405.12345');
  assert.equal(normalizeArxivIdentifier('https://arxiv.org/abs/hep-th/0603001v1'), 'hep-th/0603001');
});

test('extractMetadataFromArxivHtml extracts title, authors, abstract, and date from ar5iv HTML and strips h1 document title from body', () => {
  const sampleAr5iv = `
    <html>
      <head>
        <meta name="citation_date" content="2017/06/12" />
      </head>
      <body>
        <article class="ltx_document">
          <h1 class="ltx_title ltx_title_document">Attention Is All You Need</h1>
          <div class="ltx_authors">
            <span class="ltx_personname">Ashish Vaswani, Noam Shazeer</span>
          </div>
          <div class="ltx_abstract">
            <h6 class="ltx_title ltx_title_abstract">Abstract</h6>
            <p class="ltx_p">The dominant sequence transduction models are based on complex recurrent networks.</p>
          </div>
          <section class="ltx_section">
            <h2 class="ltx_title ltx_title_section">1 Introduction</h2>
            <p class="ltx_p">Recurrent neural networks have been established as state of the art.</p>
          </section>
        </article>
      </body>
    </html>
  `;

  const meta = extractMetadataFromArxivHtml(sampleAr5iv);
  assert.equal(meta.title, 'Attention Is All You Need');
  assert.deepEqual(meta.authors, ['Ashish Vaswani', 'Noam Shazeer']);
  assert.match(meta.abstractText, /dominant sequence transduction models/);
  assert.equal(meta.publishedDate, '2017-06');

  const body = extractStructuredTextFromAr5ivHtml(sampleAr5iv, meta.abstractText);
  assert.doesNotMatch(body, /## Attention Is All You Need/);
  assert.match(body, /## 1 Introduction/);
});

test('extractStructuredTextFromAr5ivHtml extracts nested figure <img> and inline <svg> into safe markers', () => {
  const htmlWithFigures = `
    <article class="ltx_document">
      <section class="ltx_section">
        <h2 class="ltx_title ltx_title_section">II Diagrams</h2>
        <p class="ltx_p">See Fig. 1 and Fig. 2 for details.</p>
        <figure class="ltx_figure">
          <figure class="ltx_figure_panel">
            <img src="x1.png" class="ltx_graphics" />
          </figure>
          <figcaption class="ltx_caption">Figure 1: Propagator with <math alttext="G(p)"></math>.</figcaption>
        </figure>
        <figure class="ltx_figure">
          <svg width="80" height="40"><script>alert(1)</script><circle cx="20" cy="20" r="10"/></svg>
          <figcaption class="ltx_caption">Figure 2: Inline vertex diagram.</figcaption>
        </figure>
      </section>
    </article>
  `;

  const extracted = extractStructuredTextFromAr5ivHtml(
    htmlWithFigures,
    '',
    'https://ar5iv.labs.arxiv.org/html/2401.00001/'
  );
  const parsed = parseFigureMarkersFromText(extracted);
  assert.equal(parsed.figures.length, 2);
  assert.equal(parsed.figures[0].figureNumber, '1');
  assert.match(parsed.figures[0].imageUrl, /^\/api\/arxiv-asset\?url=/);
  assert.ok(parsed.figures[0].captionEn.includes('$G(p)$'));

  assert.equal(parsed.figures[1].figureNumber, '2');
  assert.match(parsed.figures[1].imageUrl, /^data:image\/svg\+xml;base64,/);
  const svgDecoded = Buffer.from(
    parsed.figures[1].imageUrl.replace(/^data:image\/svg\+xml;base64,/, ''),
    'base64'
  ).toString('utf8');
  assert.ok(!svgDecoded.includes('<script>'));

  const encoded = encodeFigureMarker({
    figureNumber: '3',
    sourceKind: 'pdf_extracted',
    imageUrl: 'data:image/png;base64,AAAA',
    captionEn: 'Test | pipe & brackets [ok]',
  });
  const roundtrip = parseFigureMarkersFromText(encoded);
  assert.equal(roundtrip.figures[0].captionEn, 'Test | pipe & brackets [ok]');
});
