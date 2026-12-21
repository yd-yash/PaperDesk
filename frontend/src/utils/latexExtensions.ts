import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { searchKeymap } from "@codemirror/search";
import { Compartment, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

interface LatexSnippetSpec {
  label: string;
  detail: string;
  template: string; // Use "|" to mark cursor placement
}

const LATEX_SNIPPETS: LatexSnippetSpec[] = [
  { label: "\\frac", detail: "Fraction \\frac{a}{b}", template: "\\frac{|}{}" },
  { label: "\\sqrt", detail: "Square root \\sqrt{x}", template: "\\sqrt{|}" },
  { label: "\\sum", detail: "Summation \\sum_{i=1}^{n}", template: "\\sum_{i=1}^{n} |" },
  { label: "\\prod", detail: "Product \\prod_{i=1}^{n}", template: "\\prod_{i=1}^{n} |" },
  { label: "\\int", detail: "Definite integral", template: "\\int_{0}^{\\infty} | \\, dx" },
  { label: "\\lim", detail: "Limit \\lim_{x \\to \\infty}", template: "\\lim_{x \\to \\infty} |" },
  { label: "\\partial", detail: "Partial derivative symbol ∂", template: "\\partial |" },
  { label: "\\nabla", detail: "Nabla / gradient ∇", template: "\\nabla |" },
  { label: "\\mathbb{R}", detail: "Real numbers ℝ", template: "\\mathbb{R}|" },
  { label: "\\mathbb{N}", detail: "Natural numbers ℕ", template: "\\mathbb{N}|" },
  { label: "\\mathbb{Z}", detail: "Integers ℤ", template: "\\mathbb{Z}|" },
  { label: "\\mathbb{C}", detail: "Complex numbers ℂ", template: "\\mathbb{C}|" },
  { label: "\\mathbb{E}", detail: "Expectation 𝔼", template: "\\mathbb{E}[|]" },
  { label: "\\mathcal", detail: "Calligraphic font", template: "\\mathcal{|}" },
  { label: "\\mathbf", detail: "Bold math vector/matrix", template: "\\mathbf{|}" },
  { label: "\\text", detail: "Text inside math mode", template: "\\text{|}" },
  { label: "\\norm", detail: "Norm \\left\\| x \\right\\|", template: "\\left\\| | \\right\\|" },
  { label: "\\inner", detail: "Inner product ⟨u, v⟩", template: "\\langle |, \\rangle" },
  { label: "\\left(", detail: "Auto-sized parentheses", template: "\\left( | \\right)" },
  { label: "\\left[", detail: "Auto-sized brackets", template: "\\left[ | \\right]" },
  {
    label: "\\begin{pmatrix}",
    detail: "Parenthesized 2×2 matrix",
    template: "\\begin{pmatrix}\n  | &  \\\\\n   & \n\\end{pmatrix}",
  },
  {
    label: "\\begin{bmatrix}",
    detail: "Bracketed 2×2 matrix",
    template: "\\begin{bmatrix}\n  | &  \\\\\n   & \n\\end{bmatrix}",
  },
  {
    label: "\\begin{aligned}",
    detail: "Multi-line aligned equations",
    template: "\\begin{aligned}\n  | &=  \\\\\n  &= \n\\end{aligned}",
  },
  {
    label: "\\begin{cases}",
    detail: "Piecewise cases",
    template: "\\begin{cases}\n  | & \\text{if }  \\\\\n   & \\text{otherwise}\n\\end{cases}",
  },
  { label: "\\implies", detail: "Implies ⟹", template: "\\implies |" },
  { label: "\\iff", detail: "If and only if ⟺", template: "\\iff |" },
  { label: "\\forall", detail: "For all ∀", template: "\\forall |" },
  { label: "\\exists", detail: "There exists ∃", template: "\\exists |" },
  { label: "\\in", detail: "Element of ∈", template: "\\in |" },
  { label: "\\subseteq", detail: "Subset or equal ⊆", template: "\\subseteq |" },
  { label: "\\alpha", detail: "Greek α", template: "\\alpha|" },
  { label: "\\beta", detail: "Greek β", template: "\\beta|" },
  { label: "\\gamma", detail: "Greek γ", template: "\\gamma|" },
  { label: "\\delta", detail: "Greek δ", template: "\\delta|" },
  { label: "\\varepsilon", detail: "Greek ε (varepsilon)", template: "\\varepsilon|" },
  { label: "\\theta", detail: "Greek θ", template: "\\theta|" },
  { label: "\\lambda", detail: "Greek λ", template: "\\lambda|" },
  { label: "\\mu", detail: "Greek μ", template: "\\mu|" },
  { label: "\\pi", detail: "Greek π", template: "\\pi|" },
  { label: "\\sigma", detail: "Greek σ", template: "\\sigma|" },
  { label: "\\omega", detail: "Greek ω", template: "\\omega|" },
  { label: "\\Lambda", detail: "Greek Λ", template: "\\Lambda|" },
  { label: "\\Sigma", detail: "Greek Σ", template: "\\Sigma|" },
  { label: "\\Omega", detail: "Greek Ω", template: "\\Omega|" },
];

function makeSnippetCompletion(spec: LatexSnippetSpec): Completion {
  return {
    label: spec.label,
    detail: spec.detail,
    type: "keyword",
    apply: (view, _completion, from, to) => {
      const cursorOffset = spec.template.indexOf("|");
      const cleanText = spec.template.replace("|", "");
      const targetPos = cursorOffset >= 0 ? from + cursorOffset : from + cleanText.length;
      view.dispatch({
        changes: { from, to, insert: cleanText },
        selection: { anchor: targetPos },
      });
    },
  };
}

const COMPILED_COMPLETIONS = LATEX_SNIPPETS.map(makeSnippetCompletion);

function latexCompletionSource(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(/\\[A-Za-z{}[\]]*/);
  if (!match) return null;
  if (match.from === match.to && !context.explicit) return null;

  return {
    from: match.from,
    options: COMPILED_COMPLETIONS,
    validFor: /^\\[A-Za-z{}[\]]*$/,
  };
}

/**
 * Determine whether position `pos` in `docText` is currently inside $...$ or $$...$$.
 */
function isInsideMathMode(docText: string, pos: number): boolean {
  let inDisplay = false;
  let inInline = false;
  let i = 0;

  while (i < pos) {
    const ch = docText[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "$" && docText[i + 1] === "$") {
      if (!inInline) {
        inDisplay = !inDisplay;
      }
      i += 2;
      continue;
    }
    if (ch === "$" && !inDisplay) {
      inInline = !inInline;
    }
    i += 1;
  }

  return inDisplay || inInline;
}

interface QuickMathRule {
  trigger: string;
  replacement: string; // "|" indicates cursor offset
  requireNonWordBefore?: boolean;
}

const QUICK_MATH_RULES: QuickMathRule[] = [
  { trigger: "//", replacement: "\\frac{|}{}" },
  { trigger: "<=>", replacement: "\\iff |" },
  { trigger: "=>", replacement: "\\implies |" },
  { trigger: "!=", replacement: "\\neq |" },
  { trigger: "<=", replacement: "\\leq |" },
  { trigger: ">=", replacement: "\\geq |" },
  { trigger: "...", replacement: "\\ldots|" },
  { trigger: "oo", replacement: "\\infty|", requireNonWordBefore: true },
  { trigger: "RR", replacement: "\\mathbb{R}|", requireNonWordBefore: true },
  { trigger: "NN", replacement: "\\mathbb{N}|", requireNonWordBefore: true },
  { trigger: "ZZ", replacement: "\\mathbb{Z}|", requireNonWordBefore: true },
  { trigger: "CC", replacement: "\\mathbb{C}|", requireNonWordBefore: true },
];

export function createQuickMathInputHandler(): Extension {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (from !== to || text.length !== 1) return false;

    const docText = view.state.doc.toString();
    if (!isInsideMathMode(docText, from)) return false;

    const lookbackStart = Math.max(0, from - 6);
    const candidateWindow = docText.slice(lookbackStart, from) + text;

    for (const rule of QUICK_MATH_RULES) {
      if (candidateWindow.endsWith(rule.trigger)) {
        const prefixIndex = candidateWindow.length - rule.trigger.length - 1;
        if (rule.requireNonWordBefore && prefixIndex >= 0) {
          const prevChar = candidateWindow[prefixIndex];
          if (/[A-Za-z0-9\\]/.test(prevChar)) {
            continue;
          }
        }
        const replaceFrom = from - (rule.trigger.length - 1);
        const cursorIndex = rule.replacement.indexOf("|");
        const clean = rule.replacement.replace("|", "");
        const nextCursor =
          cursorIndex >= 0 ? replaceFrom + cursorIndex : replaceFrom + clean.length;

        view.dispatch({
          changes: { from: replaceFrom, to, insert: clean },
          selection: { anchor: nextCursor },
        });
        return true;
      }
    }

    return false;
  });
}

/**
 * Subtle visual highlight for $...$ and $$...$$ math regions in the source editor.
 */
const mathRegionMark = Decoration.mark({ class: "cm-math-region" });

const mathDecorationPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = this.compute(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = this.compute(update.view);
      }
    }

    compute(view: EditorView): DecorationSet {
      const ranges = [];
      const regex = /\$\$[\s\S]*?\$\$|(?<!\\)\$[^\$\n]+?\$/g;

      for (const { from, to } of view.visibleRanges) {
        const slice = view.state.doc.sliceString(from, to);
        let match: RegExpExecArray | null;
        while ((match = regex.exec(slice)) !== null) {
          const start = from + match.index;
          const end = start + match[0].length;
          ranges.push(mathRegionMark.range(start, end));
        }
      }
      return Decoration.set(ranges, true);
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

const paperdeskHighlightStyle = HighlightStyle.define([
  { tag: tags.heading1, color: "#93c5fd", fontWeight: "700", fontSize: "1.22em" },
  { tag: tags.heading2, color: "#bae6fd", fontWeight: "700", fontSize: "1.12em" },
  { tag: tags.heading3, color: "#e0f2fe", fontWeight: "600", fontSize: "1.05em" },
  { tag: tags.strong, color: "#f8fafc", fontWeight: "700" },
  { tag: tags.emphasis, color: "#fde68a", fontStyle: "italic" },
  { tag: tags.quote, color: "#94a3b8", fontStyle: "italic" },
  { tag: tags.monospace, color: "#a7f3d0" },
  { tag: tags.link, color: "#60a5fa", textDecoration: "underline" },
  { tag: tags.url, color: "#38bdf8" },
  { tag: tags.keyword, color: "#c084fc" },
  { tag: tags.comment, color: "#64748b" },
]);

const paperdeskEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "#131c2e",
      color: "#e2e8f0",
      fontSize: "14px",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily:
        '"JetBrains Mono", "Ubuntu Mono", "Fira Code", "Consolas", monospace',
      lineHeight: "1.7",
    },
    ".cm-content": {
      padding: "16px 18px 48px",
      caretColor: "#60a5fa",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#60a5fa",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "rgba(59, 130, 246, 0.28) !important",
      },
    ".cm-activeLine": {
      backgroundColor: "rgba(30, 41, 59, 0.55)",
    },
    ".cm-gutters": {
      backgroundColor: "#0f172a",
      color: "#475569",
      borderRight: "1px solid #1e293b",
    },
    ".cm-math-region": {
      backgroundColor: "rgba(56, 189, 248, 0.09)",
      color: "#7dd3fc",
      borderRadius: "3px",
      padding: "0 2px",
    },
    ".cm-citation-chip": {
      display: "inline-flex",
      alignItems: "center",
      marginLeft: "4px",
      padding: "0 5px",
      borderRadius: "4px",
      backgroundColor: "rgba(59, 130, 246, 0.22)",
      border: "1px solid rgba(96, 165, 250, 0.45)",
      color: "#93c5fd",
      fontSize: "11px",
      lineHeight: "1.35",
      cursor: "pointer",
      userSelect: "none",
    },
    ".cm-citation-chip:hover": {
      backgroundColor: "#2563eb",
      color: "#ffffff",
    },
    ".cm-tooltip": {
      backgroundColor: "#1e293b",
      border: "1px solid #334155",
      color: "#f1f5f9",
      borderRadius: "6px",
      boxShadow: "0 8px 24px rgba(0, 0, 0, 0.4)",
    },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "#2563eb",
      color: "#ffffff",
    },
  },
  { dark: true }
);

class CitationJumpWidget extends WidgetType {
  readonly target: { annotationId?: number; pageNumber?: number };
  readonly onJump: (target: { annotationId?: number; pageNumber?: number }) => void;

  constructor(
    target: { annotationId?: number; pageNumber?: number },
    onJump: (target: { annotationId?: number; pageNumber?: number }) => void
  ) {
    super();
    this.target = target;
    this.onJump = onJump;
  }

  eq(other: CitationJumpWidget): boolean {
    return (
      this.target.annotationId === other.target.annotationId &&
      this.target.pageNumber === other.target.pageNumber
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-citation-chip";
    span.textContent = "↗ PDF";
    span.title = this.target.annotationId
      ? `Jump to highlight #${this.target.annotationId} in PDF`
      : `Jump to PDF page ${this.target.pageNumber}`;
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onJump(this.target);
    });
    return span;
  }
}

function createCitationJumpPlugin(
  onJump: (target: { annotationId?: number; pageNumber?: number }) => void
): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.compute(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.compute(update.view);
        }
      }

      compute(view: EditorView): DecorationSet {
        const widgets = [];
        const regex = /\[[^\]]+\]\(#(annot|page)-(\d+)\)/g;

        for (const { from, to } of view.visibleRanges) {
          const slice = view.state.doc.sliceString(from, to);
          let match: RegExpExecArray | null;
          while ((match = regex.exec(slice)) !== null) {
            const kind = match[1];
            const idNum = Number(match[2]);
            const endPos = from + match.index + match[0].length;
            const target =
              kind === "annot"
                ? { annotationId: idNum }
                : { pageNumber: idNum };
            widgets.push(
              Decoration.widget({
                widget: new CitationJumpWidget(target, onJump),
                side: 1,
              }).range(endPos)
            );
          }
        }
        return Decoration.set(widgets, true);
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}

export const quickMathCompartment = new Compartment();

export function createNotesEditorExtensions(options: {
  placeholderText: string;
  enableQuickMath: boolean;
  onChange: (value: string) => void;
  onSaveShortcut: () => void;
  onJumpToCitation?: (target: { annotationId?: number; pageNumber?: number }) => void;
}): Extension[] {
  return [
    history(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    EditorView.lineWrapping,
    markdown({
      base: markdownLanguage,
      codeLanguages: languages,
    }),
    syntaxHighlighting(paperdeskHighlightStyle),
    paperdeskEditorTheme,
    mathDecorationPlugin,
    ...(options.onJumpToCitation
      ? [createCitationJumpPlugin(options.onJumpToCitation)]
      : []),
    cmPlaceholder(options.placeholderText),
    autocompletion({
      override: [latexCompletionSource],
      activateOnTyping: true,
    }),
    quickMathCompartment.of(
      options.enableQuickMath ? createQuickMathInputHandler() : []
    ),
    keymap.of([
      {
        key: "Mod-s",
        run: () => {
          options.onSaveShortcut();
          return true;
        },
      },
      indentWithTab,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
      ...completionKeymap,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        options.onChange(update.state.doc.toString());
      }
    }),
  ];
}
