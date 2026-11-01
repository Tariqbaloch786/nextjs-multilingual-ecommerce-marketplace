/**
 * Serialises structured data for an inline `<script type="application/ld+json">`.
 *
 * JSON.stringify leaves "<", ">" and "&" as they are, so seller-controlled text
 * such as "</script><script>…" in a product name would end the script element
 * and run as HTML. Escaping them (and the U+2028/U+2029 line separators) as
 * \uXXXX keeps the JSON identical for every parser while making it inert in HTML.
 * Use it for every dangerouslySetInnerHTML JSON-LD block.
 */
const UNSAFE_IN_SCRIPT = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, "g");

export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(UNSAFE_IN_SCRIPT, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
}
