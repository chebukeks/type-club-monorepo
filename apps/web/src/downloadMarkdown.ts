import { articlesApi } from "./api";
import { refreshMarkdownContents } from "@type-club/editor";

export async function downloadMarkdown(id: number, slug: string, includeNotes: boolean) {
  const { content } = await articlesApi.download(id, includeNotes);
  saveMarkdown(content, slug);
}

export function saveMarkdown(content: string, slug: string) {
  const url = URL.createObjectURL(new Blob([refreshMarkdownContents(content)], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
