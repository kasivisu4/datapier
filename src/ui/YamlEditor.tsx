// A YAML editor: coloured, with line numbers, folding, search, and the line with a mistake marked.
import { useEffect, useRef } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { Decoration, MatchDecorator, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { CODE_COLORS } from './codeColors';


// The YAML grammar doesn't tell numbers and true/false from text, so they are marked here.
const values = new MatchDecorator({ regexp: /(?<=(?::|-) )(?:-?\d+(?:\.\d+)?|true|false|null)(?=$|, | \})/g, decoration: Decoration.mark({ class: 'yaml-value' }) });
const VALUES = ViewPlugin.fromClass(class {
  marks: DecorationSet;
  constructor(view: EditorView) { this.marks = values.createDeco(view); }
  update(u: ViewUpdate) { this.marks = values.updateDeco(u, this.marks); }
}, { decorations: (p) => p.marks });

export function YamlEditor({ text, onChange, problem, label }: { text: string; onChange: (text: string) => void; problem?: { message: string; line?: number } | null; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    view.current = new EditorView({
      parent: host.current!,
      doc: text,
      extensions: [
        CODE_COLORS, keymap.of([indentWithTab]), basicSetup, yaml(), VALUES, lintGutter(), EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.updateListener.of((u) => { if (u.docChanged) changed.current(u.state.doc.toString()); }),
      ],
    });
    return () => view.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Another chart was picked, the edits were reset, or the dashboard changed.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
  }, [text]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const line = problem?.line && problem.line <= v.state.doc.lines ? v.state.doc.line(problem.line) : null;
    v.dispatch(setDiagnostics(v.state, line ? [{ from: line.from, to: line.to, severity: 'error', message: problem!.message }] : []));
  }, [problem]);
  return <div ref={host} className="h-full min-h-0" />;
}
