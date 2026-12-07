import React from "react";
import Markdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { safeStoreDemoVideo } from "../../lib/store/public-presentation.js";

export function StoreDescription({ markdown, demoVideoUrl, title = "sản phẩm" }: { markdown: string; demoVideoUrl?: string | null; title?: string }) {
  const demoVideo = safeStoreDemoVideo(demoVideoUrl);
  return (
    <div>
      <div className="prose prose-sm max-w-none text-ink-700 prose-headings:font-display prose-headings:text-ink-900 prose-a:text-brand-700 prose-a:no-underline hover:prose-a:underline"><Markdown rehypePlugins={[rehypeSanitize]}>{markdown}</Markdown></div>
      {demoVideo ? <div className="mt-5 space-y-3 border-t border-canvas-200 pt-4 text-sm">
        {demoVideo?.kind === "embed" ? <iframe title={`Video giới thiệu ${title}`} src={demoVideo.url} sandbox="allow-scripts allow-presentation" referrerPolicy="no-referrer" className="aspect-video w-full rounded-xl border border-canvas-200 bg-canvas-100" /> : null}
        {demoVideo?.kind === "link" ? <a href={demoVideo.url} target="_blank" rel="noreferrer" className="inline-flex font-semibold text-brand-700 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Xem video giới thiệu</a> : null}
      </div> : null}
    </div>
  );
}
