import { Fragment, type ReactNode } from "react";
import { parseRichText, safeRichTextHref, type RichBlock, type RichInline } from "@/lib/rich-text";

/**
 * Renders the safe Markdown subset of `src/lib/rich-text.ts` as React
 * elements (no dangerouslySetInnerHTML, no hooks), so it works in server and
 * client components, on the storefront and in the admin preview.
 *
 * Plain text renders exactly like the product page did before:
 *   <div className={className}><p className="leading-relaxed">paragraph</p>…</div>
 *
 * Links: only http(s), root-relative and #fragment targets survive parsing;
 * every link gets rel="nofollow ugc noopener", absolute ones open in a new tab.
 *
 * Sanitised on render, not only on save: the stored text is parsed here on
 * every render (whenever and however it was stored), React escapes every text
 * node, and each link target is checked again with safeRichTextHref right
 * before it becomes an href — a link that fails renders as its plain label.
 */
export interface RichTextProps {
  /** Source text (Markdown subset or plain paragraphs). Nothing renders when empty. */
  text: string | null | undefined;
  /** Classes of the wrapper element (spacing between blocks, font size, colour, width). */
  className?: string;
  /** Classes of each paragraph (default "leading-relaxed", as on the product page). */
  paragraphClassName?: string;
  /** HTML level of "#"/"##" headings; "###" and deeper render one level below (default 3 → h3 / h4). */
  headingLevel?: 2 | 3 | 4 | 5;
  /** Wrapper element (default div). */
  as?: "div" | "section" | "article";
  /** Language of the text when it differs from the page (user content, translation previews). */
  lang?: string;
  id?: string;
}

const LINK_CLASS = "font-medium text-brand-700 underline underline-offset-2 hover:text-brand-800";
const LINK_REL = "nofollow ugc noopener";

function renderInline(nodes: readonly RichInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.value;
      case "strong":
        return (
          <strong key={index} className="font-semibold">
            {renderInline(node.children)}
          </strong>
        );
      case "em":
        return <em key={index}>{renderInline(node.children)}</em>;
      case "link": {
        // Defence in depth: never trust the AST's href, re-validate it at the last moment.
        const target = safeRichTextHref(node.href);
        if (!target) return <Fragment key={index}>{renderInline(node.children)}</Fragment>;
        return target.external ? (
          <a key={index} href={target.href} rel={LINK_REL} target="_blank" className={LINK_CLASS}>
            {renderInline(node.children)}
          </a>
        ) : (
          <a key={index} href={target.href} rel={LINK_REL} className={LINK_CLASS}>
            {renderInline(node.children)}
          </a>
        );
      }
      default:
        return null;
    }
  });
}

function renderBlock(block: RichBlock, index: number, paragraphClassName: string, headingLevel: number): ReactNode {
  switch (block.type) {
    case "paragraph":
      return (
        <p key={index} className={paragraphClassName}>
          {renderInline(block.children)}
        </p>
      );
    case "heading": {
      const level = Math.min(6, headingLevel + (block.level - 1));
      const Tag = `h${level}` as "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Tag key={index} className={block.level === 1 ? "pt-1 text-base leading-snug font-semibold md:text-lg" : "pt-1 leading-snug font-semibold"}>
          {renderInline(block.children)}
        </Tag>
      );
    }
    case "list":
      return block.ordered ? (
        <ol key={index} start={block.start !== 1 ? block.start : undefined} className="list-decimal space-y-1 ps-5 leading-relaxed">
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item)}</li>
          ))}
        </ol>
      ) : (
        <ul key={index} className="list-disc space-y-1 ps-5 leading-relaxed">
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInline(item)}</li>
          ))}
        </ul>
      );
  }
}

export function RichText({ text, className, paragraphClassName = "leading-relaxed", headingLevel = 3, as: Wrapper = "div", lang, id }: RichTextProps) {
  const { blocks } = parseRichText(text);
  if (blocks.length === 0) return null;
  return (
    <Wrapper id={id} lang={lang} className={className}>
      {blocks.map((block, index) => renderBlock(block, index, paragraphClassName, headingLevel))}
    </Wrapper>
  );
}
