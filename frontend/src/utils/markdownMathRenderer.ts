import DOMPurify from "dompurify";
import katex from "katex";
import { marked } from "marked";

marked.setOptions({
  gfm: true,
  breaks: false,
});

/**
 * Render Markdown + LaTeX math cleanly without Markdown mangling underscores
 * (`x_1 + x_2`) or double backslashes (`\\`) inside LaTeX matrices/aligned blocks.
 */
export function renderMarkdownWithMath(markdownSource: string): string {
  if (!markdownSource.trim()) {
    return "";
  }

  const codePlaceholders: string[] = [];
  const mathHtmlBlocks: string[] = [];

  // 1. Temporarily protect fenced code blocks and inline code spans so `$` inside code is untouched.
  let protectedText = markdownSource.replace(
    /```[\s\S]*?```|`[^`\n]+`/g,
    (codeChunk) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(codeChunk);
      return `@@PDCODE_${idx}@@`;
    }
  );

  const stashMath = (latex: string, displayMode: boolean): string => {
    const trimmed = latex.trim();
    if (!trimmed) return "";
    const idx = mathHtmlBlocks.length;
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: "ignore",
    });
    mathHtmlBlocks.push(
      displayMode ? `<div class="katex-block">${html}</div>` : html
    );
    return displayMode ? `\n\n@@PDMATH_${idx}@@\n\n` : `@@PDMATH_${idx}@@`;
  };

  // 2. Extract display math ($$...$$ and \[...\])
  protectedText = protectedText.replace(/\$\$([\s\S]*?)\$\$/g, (_m, expr) =>
    stashMath(expr, true)
  );
  protectedText = protectedText.replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) =>
    stashMath(expr, true)
  );

  // 3. Extract inline math (\(...\) and $...$)
  protectedText = protectedText.replace(/\\\((.+?)\\\)/g, (_m, expr) =>
    stashMath(expr, false)
  );
  protectedText = protectedText.replace(
    /(?<!\$)\$(?!\$)([^\$\n]+?)(?<!\\)\$(?!\$)/g,
    (_m, expr) => stashMath(expr, false)
  );

  // 4. Restore code spans so Marked formats them normally
  protectedText = protectedText.replace(
    /@@PDCODE_(\d+)@@/g,
    (_m, idxStr) => codePlaceholders[Number(idxStr)] ?? ""
  );

  // 5. Parse Markdown and sanitize user HTML
  const parsedMarkdown = marked.parse(protectedText, { async: false }) as string;
  const sanitized = DOMPurify.sanitize(parsedMarkdown);

  // 6. Inject rendered KaTeX output (already safe with trust: false)
  return sanitized.replace(
    /@@PDMATH_(\d+)@@/g,
    (_m, idxStr) => mathHtmlBlocks[Number(idxStr)] ?? ""
  );
}
