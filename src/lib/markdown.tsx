/* eslint-disable react-refresh/only-export-components */
import { Fragment, type ReactNode } from 'react';

// Tiny, safe markdown subset rendered to React elements (never innerHTML).
// Supports: # headings, - bullets, 1. numbered, - [ ] checklists, > quotes,
// --- rules, **bold**, *italic*, `code`, [links](https://…).

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${keyBase}-${i++}`;
    if (tok.startsWith('**')) out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) out.push(<code key={k}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('[')) {
      const label = tok.slice(1, tok.indexOf(']'));
      out.push(
        <a key={k} href={m[2]} target="_blank" rel="noopener noreferrer">
          {label}
        </a>,
      );
    } else out.push(<em key={k}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source, onToggleCheck }: { source: string; onToggleCheck?: (lineIndex: number) => void }) {
  const lines = source.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `b${i}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const Tag = (level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5') as 'h3';
      blocks.push(<Tag key={k}>{inline(h[2], k)}</Tag>);
      i++;
      continue;
    }
    if (/^---+\s*$/.test(line)) {
      blocks.push(<hr key={k} />);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={k}>{inline(quote.join(' '), k)}</blockquote>);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const idx = i;
        const body = lines[i].replace(/^\s*[-*]\s+/, '');
        const check = /^\[( |x|X)\]\s?(.*)$/.exec(body);
        if (check) {
          const done = check[1] !== ' ';
          items.push(
            <li key={idx} className={`md-check${done ? ' is-done' : ''}`}>
              <input type="checkbox" checked={done} onChange={() => onToggleCheck?.(idx)} disabled={!onToggleCheck} aria-label={check[2] || 'Checklist item'} />
              <span>{inline(check[2], `c${idx}`)}</span>
            </li>,
          );
        } else items.push(<li key={idx}>{inline(body, `l${idx}`)}</li>);
        i++;
      }
      blocks.push(<ul key={k}>{items}</ul>);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(/^\s*\d+[.)]\s+/, ''), `o${i}`)}</li>);
        i++;
      }
      blocks.push(<ol key={k}>{items}</ol>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|>|\s*[-*]\s|\s*\d+[.)]\s|---)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(
      <p key={k}>
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${k}-${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="md">{blocks}</div>;
}

export function toggleChecklistLine(source: string, lineIndex: number): string {
  const lines = source.split('\n');
  const l = lines[lineIndex];
  if (l === undefined) return source;
  lines[lineIndex] = l.replace(/\[( |x|X)\]/, (m) => (m === '[ ]' ? '[x]' : '[ ]'));
  return lines.join('\n');
}
