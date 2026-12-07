import React from 'react';
import katex from 'katex';
import { sanitizeExternalUrl } from '../utils/urlSafety';
import {
  normalizeAcademicMathDelimiters,
  sanitizeLatexFormula,
} from '../utils/latexSanitizer';

export { normalizeAcademicMathDelimiters, sanitizeLatexFormula };

interface LatexBlockProps {
  latex: string;
  displayMode?: boolean;
  equationNumber?: string;
  className?: string;
}

function renderKatexSafely(latex: string, displayMode: boolean): string | null {
  const trimmed = (latex || '').trim();
  if (!trimmed) return null;

  const baseOpts = {
    displayMode,
    strict: false as const,
    trust: false,
    maxExpand: 1000,
    maxSize: 50,
  };

  try {
    return katex.renderToString(trimmed, { ...baseOpts, throwOnError: true });
  } catch {
    const repaired = sanitizeLatexFormula(trimmed);
    try {
      return katex.renderToString(repaired, { ...baseOpts, throwOnError: true });
    } catch {
      return null;
    }
  }
}

export const LatexBlock: React.FC<LatexBlockProps> = ({
  latex,
  displayMode = false,
  equationNumber,
  className = '',
}) => {
  const html = React.useMemo<string | null>(
    () => renderKatexSafely(latex, displayMode),
    [latex, displayMode]
  );

  if (!latex || !latex.trim()) {
    return null;
  }

  if (displayMode) {
    return (
      <div
        data-latex={`$$${latex}$$`}
        className={`my-4 py-3 px-4 bg-slate-50/90 border border-slate-200/80 rounded-md flex items-center justify-between gap-3 ${className}`}
      >
        {html !== null ? (
          <div
            className="min-w-0 flex-1 text-center text-slate-900 overflow-x-auto overflow-y-hidden [&_.katex-display]:my-0"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <code className="min-w-0 flex-1 text-center text-xs font-mono text-slate-700 break-all">
            {sanitizeLatexFormula(latex)}
          </code>
        )}
        {equationNumber && (
          <span className="font-mono-tabular text-xs text-slate-500 shrink-0 select-all">
            ({equationNumber})
          </span>
        )}
      </div>
    );
  }

  if (html === null) {
    return (
      <code
        data-latex={`$${latex}$`}
        className={`font-mono text-[0.92em] text-slate-800 ${className}`}
      >
        {sanitizeLatexFormula(latex)}
      </code>
    );
  }

  return (
    <span
      data-latex={`$${latex}$`}
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

interface MixedAcademicTextProps {
  text: string;
  className?: string;
}

function renderFormattedPlainSegment(rawSeg: string, keyPrefix: string): React.ReactNode {
  const cleaned = rawSeg
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^(\s*)[*+-]\s+/gm, '$1• ');

  const tokenRegex =
    /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+?\*\*|`[^`\n]+?`|(?<!\*)\*[^*\n]+?\*(?!\*))/g;
  const parts = cleaned.split(tokenRegex);

  return parts.map((part, i) => {
    if (part.startsWith('[')) {
      const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        const safeHref = sanitizeExternalUrl(linkMatch[2]);
        if (safeHref) {
          return (
            <a
              key={`${keyPrefix}-lnk-${i}`}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-blue-600 hover:text-blue-800 underline underline-offset-2 break-all"
            >
              {linkMatch[1]}
            </a>
          );
        }
      }
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${i}`} className="font-semibold text-current">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={`${keyPrefix}-c-${i}`}
          className="px-1 py-0.5 bg-slate-100 text-slate-800 rounded font-mono text-[0.92em]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={`${keyPrefix}-i-${i}`} className="italic text-current">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${i}`}>{part}</React.Fragment>;
  });
}

/**
 * Splits Chinese/English academic prose containing $$...$$ or $...$ LaTeX segments
 * and renders math expressions via KaTeX inline or display mode, plus Markdown links, **bold**, *italic*, and `code`.
 */
export const MixedAcademicText: React.FC<MixedAcademicTextProps> = ({
  text,
  className = '',
}) => {
  const segments = React.useMemo(() => {
    if (!text) return [];
    const prepared = normalizeAcademicMathDelimiters(text);
    const regex = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\])+\$)/g;
    const parts = prepared.split(regex);
    return parts.filter((p) => p !== '');
  }, [text]);

  return (
    <span className={className}>
      {segments.map((seg, index) => {
        if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) {
          const innerLatex = seg.slice(2, -2).trim();
          return <LatexBlock key={index} latex={innerLatex} displayMode={true} />;
        }
        if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
          const innerLatex = seg.slice(1, -1).trim();
          return <LatexBlock key={index} latex={innerLatex} displayMode={false} />;
        }
        return (
          <React.Fragment key={index}>
            {renderFormattedPlainSegment(seg, `seg-${index}`)}
          </React.Fragment>
        );
      })}
    </span>
  );
};
