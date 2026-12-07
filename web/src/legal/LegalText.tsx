// SPDX-License-Identifier: AGPL-3.0-or-later
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Legal } from "./legal";

const remarkPlugins = [remarkGfm];

// The operator's text, or the shipped one: no raw HTML (skipped), no image (nothing is loaded from elsewhere), links
// open beside the app.
const components: Components = {
  h1: ({ node: _, ...props }) => <h2 className="mt-6 mb-2 text-xl font-bold text-text first:mt-0" {...props} />,
  h2: ({ node: _, ...props }) => <h3 className="mt-5 mb-2 text-base font-bold text-text" {...props} />,
  h3: ({ node: _, ...props }) => <h4 className="mt-4 mb-1 text-base font-semibold text-text" {...props} />,
  h4: ({ node: _, ...props }) => <h5 className="mt-3 mb-1 text-sm font-semibold text-text" {...props} />,
  h5: ({ node: _, ...props }) => <h6 className="mt-3 mb-1 text-sm font-semibold text-text" {...props} />,
  h6: ({ node: _, ...props }) => <h6 className="mt-3 mb-1 text-sm font-semibold text-muted" {...props} />,
  p: ({ node: _, ...props }) => <p className="my-2" {...props} />,
  ul: ({ node: _, ...props }) => <ul className="my-2 list-disc pl-6" {...props} />,
  ol: ({ node: _, ...props }) => <ol className="my-2 list-decimal pl-6" {...props} />,
  li: ({ node: _, ...props }) => <li className="my-1" {...props} />,
  code: ({ node: _, ...props }) => <code className="font-mono text-[0.85em]" {...props} />,
  a: ({ node: _, ...props }) => <a className="text-accent-text underline underline-offset-4" target="_blank" rel="noopener noreferrer" {...props} />,
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

/** The imprint (where the operator wrote one) above the privacy statement, each under its own anchor. */
export default function LegalText({ legal }: { legal: Legal }) {
  return (
    <div className="flex flex-col gap-8 break-words text-text-body">
      {legal.imprint && (
        <section id="imprint">
          <ReactMarkdown remarkPlugins={remarkPlugins} skipHtml components={components}>
            {legal.imprint}
          </ReactMarkdown>
        </section>
      )}
      <section id="privacy">
        <ReactMarkdown remarkPlugins={remarkPlugins} skipHtml components={components}>
          {legal.privacy}
        </ReactMarkdown>
      </section>
    </div>
  );
}
