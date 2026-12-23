// Wording is sensitive: a rewritten version made qwen3.5-plus garble the start of its
// output in 6 of 10 runs. Re-test several runs per model before changing it.
export const DEFAULT_PROMPT = `Transcribe the content in this image into Markdown format:
1. Preserve all text and numbers exactly as they appear, in the original language
2. Use LaTeX for math expressions only: inline with $...$, block with $$...$$ (never \\( \\) or \\[ \\]). Keep ordinary text and headings as plain Markdown
3. If the image contains tables, transcribe them into standard Markdown table format. Maintain the original row and column structure; leave blank cells empty.
4. Skip crossed-out text, and write [illegible] for anything you cannot read
5. Describe diagrams or drawings in one short line, such as [Figure: description]
6. Output only the Markdown, no extra commentary, and no added title or closing remarks
7. Do NOT wrap the final response in any markdown code fences or code blocks`;

/** Default prompt, followed by the user's own instructions when there are any. */
export function buildPrompt(customInstructions: string): string {
  const custom = customInstructions.trim();
  if (!custom) return DEFAULT_PROMPT;
  return `${DEFAULT_PROMPT}

Additional instructions from the user. Where they conflict with the rules above, follow these:
${custom}`;
}
