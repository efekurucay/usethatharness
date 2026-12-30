import { basicSetup } from 'codemirror';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { LanguageDescription, HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { indentWithTab, historyField, redo, toggleComment } from '@codemirror/commands';
import { gotoLine, openSearchPanel } from '@codemirror/search';
import { MergeView, unifiedMergeView, goToNextChunk, goToPreviousChunk } from '@codemirror/merge';
import { tags } from '@lezer/highlight';
import { marked } from 'marked';

const colors = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--muted)' },
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--review)' },
  { tag: [tags.string, tags.regexp, tags.attributeValue], color: 'var(--done)' },
  { tag: [tags.number, tags.bool, tags.atom, tags.constant(tags.name)], color: 'var(--waits)' },
  { tag: [tags.function(tags.variableName), tags.typeName, tags.tagName, tags.heading, tags.propertyName], color: 'var(--works)' },
  { tag: [tags.link, tags.url], color: 'var(--accent)' },
]);

export function edit(parent, { name, item, text, original, split, wrap, changed, history }) {
  const indent = item.indent ?? { size: 2 };
  const lang = LanguageDescription.matchFilename(languages, name);
  const common = [
    basicSetup, syntaxHighlighting(colors),
    EditorState.tabSize.of(indent.size),
    indentUnit.of(indent.style === 'tab' ? '\t' : ' '.repeat(indent.size)),
    ...(wrap ? [EditorView.lineWrapping] : []),
    ...(lang?.support ? [lang.support] : []),
    Prec.high(keymap.of([
      indentWithTab,
      { key: 'Mod-Shift-z', run: redo },
      { key: 'Mod-g', run: gotoLine },
      { key: 'Mod-f', run: openSearchPanel },
      { key: 'Mod-/', run: toggleComment },
    ])),
  ];
  const locked = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0' })];
  const extensions = [
    common, item.reason ? locked : [],
    history ? historyField.init(() => history) : [],
    EditorView.updateListener.of((update) => {
      if (update.docChanged) changed(update.state.doc.toString());
    }),
  ];
  let merge, view;
  if (original !== undefined && split) {
    merge = new MergeView({ parent, a: { doc: original, extensions: [common, locked] }, b: { doc: text, extensions } });
    view = merge.b;
  } else {
    if (original !== undefined) extensions.push(unifiedMergeView({ original, mergeControls: false }));
    view = new EditorView({ parent, doc: text, extensions });
  }
  return {
    view,
    history: () => view.state.field(historyField),
    destroy: () => (merge ?? view).destroy(),
    move: (next) => (next ? goToNextChunk : goToPreviousChunk)(view),
    focus(line) {
      if (line) {
        const anchor = view.state.doc.line(Math.min(line, view.state.doc.lines)).from;
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
      }
      view.focus();
    },
  };
}

export async function syntax(name) {
  await LanguageDescription.matchFilename(languages, name)?.load();
}

// Only construct elements we understand. HTML tokens and image descriptions stay text.
export function markdown(parent, text) {
  function render(node, tokens) {
    for (const token of tokens) {
      const { type, text = '', href, items } = token;
      if (type === 'space') continue;
      const tag = {
        paragraph: 'p', heading: 'h' + token.depth, blockquote: 'blockquote', strong: 'strong',
        em: 'em', del: 'del', codespan: 'code', code: 'pre', br: 'br', hr: 'hr',
        list: token.ordered ? 'ol' : 'ul', list_item: 'li', link: 'a',
      }[type];
      if (!tag) {
        if (token.tokens) render(node, token.tokens);
        else node.append(text || token.raw);
        continue;
      }
      const child = document.createElement(tag);
      if (type === 'link' && /^https?:\/\//i.test(href)) {
        child.href = href;
        child.onclick = (event) => {
          event.preventDefault();
          window.workspace.link(href);
        };
      }
      if (items || token.tokens) render(child, items || token.tokens);
      else child.textContent = text;
      node.append(child);
    }
  }
  render(parent, marked.lexer(text));
}
