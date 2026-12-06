'use client';

import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  // Handle markdown links [label](url), bold **...**, italic *...*, and inline code `...` cleanly (even when nested!)
  const pattern = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  const parts = text.split(pattern);
  return parts.map((tok, i) => {
    if (!tok) return null;
    const linkMatch = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={i}
          href={linkMatch[2]}
          target="_blank"
          rel="noreferrer"
          className="text-water underline decoration-water/50 hover:decoration-water"
        >
          {linkMatch[1]}
        </a>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**')) {
      // Strip any inner backticks cleanly inside bold tokens so raw ` never leaks
      const inner = tok.slice(2, -2).replace(/^`(.+)`$/, '$1');
      return (
        <strong key={i} className="font-semibold text-ink">
          {inner}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={i}
          className="rounded-[4px] border border-line bg-basin/90 px-1.5 py-0.5 font-mono text-[11px] text-flow-soft"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return (
        <em key={i} className="italic text-slate">
          {tok.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function parseTable(lines: string[], startIdx: number): { element: React.ReactNode; nextIdx: number } | null {
  if (startIdx + 1 >= lines.length) return null;
  const headerLine = lines[startIdx]?.trim() || '';
  const sepLine = lines[startIdx + 1]?.trim() || '';
  if (!headerLine.startsWith('|') || !sepLine.startsWith('|') || !sepLine.includes('---')) return null;

  const splitRow = (line: string) =>
    line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  const headers = splitRow(headerLine);
  const rows: string[][] = [];
  let idx = startIdx + 2;
  while (idx < lines.length && (lines[idx]?.trim() || '').startsWith('|')) {
    rows.push(splitRow(lines[idx]!.trim()));
    idx++;
  }

  const element = (
    <div key={`tbl-${startIdx}`} className="my-3 overflow-x-auto rounded-[10px] border border-line/80 bg-panel/60">
      <table className="w-full text-left text-[11.5px] border-collapse">
        <thead>
          <tr className="border-b border-line bg-raised/50 text-[10.5px] font-semibold text-slate">
            {headers.map((h, hi) => (
              <th key={hi} className="px-3 py-2 whitespace-nowrap">
                {renderInline(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((r, ri) => (
            <tr key={ri} className="hover:bg-raised/30 transition-colors">
              {r.map((cell, ci) => (
                <td key={ci} className={`px-3 py-1.5 whitespace-nowrap ${ci === 0 ? 'font-medium text-ink' : 'font-mono text-ink/90'}`}>
                  {renderInline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return { element, nextIdx: idx };
}

export function AgentMarkdown({ content, expanded = false }: { content: string; expanded?: boolean }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|')) {
      const tbl = parseTable(lines, i);
      if (tbl) {
        blocks.push(tbl.element);
        i = tbl.nextIdx;
        continue;
      }
    }

    // Horizontal rule (---)
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-line/60" />);
      i++;
      continue;
    }

    // Headings (## / ### / ####)
    if (trimmed.startsWith('#### ') || trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      const isSub = trimmed.startsWith('#### ');
      const title = trimmed.replace(/^#{2,4}\s+/, '');
      blocks.push(
        <h4
          key={`h-${i}`}
          className={`font-display font-semibold tracking-tight ${
            isSub
              ? expanded
                ? 'text-[13.5px] text-ink pt-2'
                : 'text-[12px] text-ink pt-1.5'
              : expanded
              ? 'text-[15.5px] text-ink pt-3.5 pb-1'
              : 'text-[13px] text-ink pt-2.5 pb-0.5'
          }`}
        >
          {renderInline(title)}
        </h4>
      );
      i++;
      continue;
    }

    // Bullet points (- or *)
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const items: string[] = [];
      while (i < lines.length) {
        const t = (lines[i] ?? '').trim();
        if (t.startsWith('- ') || t.startsWith('* ')) {
          items.push(t.slice(2));
          i++;
        } else break;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="space-y-1.5 my-1">
          {items.map((item, ii) => (
            <li key={ii} className="flex items-start gap-2">
              <span className="mt-[7px] h-1.5 w-1.5 rounded-full bg-flow shrink-0" aria-hidden="true" />
              <span className="flex-1 leading-relaxed">{renderInline(item)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list (1. 2. 3.)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="space-y-1.5 my-1">
          {items.map((item, ii) => (
            <li key={ii} className="flex items-start gap-2">
              <span className="font-mono text-[11px] font-semibold text-flow-soft shrink-0 mt-0.5">{ii + 1}.</span>
              <span className="flex-1 leading-relaxed">{renderInline(item)}</span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Standard paragraph
    blocks.push(
      <p key={`p-${i}`} className="leading-relaxed">
        {renderInline(trimmed)}
      </p>
    );
    i++;
  }

  return (
    <div className={`space-y-2 text-ink/95 break-words ${expanded ? 'text-[13.5px] leading-[1.65]' : 'text-[12px] leading-[1.55]'}`}>
      {blocks}
    </div>
  );
}
