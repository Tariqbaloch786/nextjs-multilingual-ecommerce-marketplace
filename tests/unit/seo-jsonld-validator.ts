/**
 * A small schema check for the JSON-LD the storefront emits (no dependencies).
 *
 * For each schema.org type we use it knows the allowed properties (anything else is
 * reported, which catches typos such as "priceCurency"), their value types, the
 * properties schema.org / Google's rich-result documentation require, and Google's extra
 * rules:
 *
 *   Product          name; image; at least one of offers / review / aggregateRating
 *   Offer            price (≥ 0 number), priceCurrency (ISO 4217), availability (schema.org enum)
 *   AggregateRating  ratingValue within worstRating…bestRating; reviewCount or ratingCount ≥ 1
 *   BreadcrumbList   ListItems with position 1…n, name, and item (optional on the last one)
 *   ItemList         ListItems with position 1…n and an absolute url, all on one origin
 *   Organization     name, url; logo as URL or ImageObject (≥ 112×112 when sizes are given)
 *   WebSite          name, url; SearchAction whose urlTemplate contains {x} for "required name=x"
 *
 * Every URL must be absolute http(s); null, empty strings and empty arrays are errors.
 */

export interface JsonLdIssue {
  path: string;
  message: string;
}

type Checker = (value: unknown, path: string, issues: JsonLdIssue[]) => void;

interface TypeSpec {
  properties: Record<string, Checker>;
  required?: readonly string[];
  /** Cross-property rules. */
  rules?: (node: Record<string, unknown>, path: string, issues: JsonLdIssue[]) => void;
}

const SCHEMA_CONTEXT = "https://schema.org";
const AVAILABILITY = new Set(
  ["InStock", "OutOfStock", "PreOrder", "BackOrder", "Discontinued", "InStoreOnly", "LimitedAvailability", "OnlineOnly", "SoldOut", "PreSale", "Reserved", "MadeToOrder"].map(
    (value) => `https://schema.org/${value}`,
  ),
);
const CONDITION = new Set(["NewCondition", "UsedCondition", "RefurbishedCondition", "DamagedCondition"].map((value) => `https://schema.org/${value}`));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function absoluteUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const text: Checker = (value, path, issues) => {
  if (typeof value !== "string" || value.trim() === "") issues.push({ path, message: "expected a non-empty string" });
};
const url: Checker = (value, path, issues) => {
  if (!absoluteUrl(value)) issues.push({ path, message: `expected an absolute http(s) URL, got ${JSON.stringify(value)}` });
};
const number =
  (min = -Infinity): Checker =>
  (value, path, issues) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min) issues.push({ path, message: `expected a number ≥ ${min}` });
  };
const integer =
  (min: number): Checker =>
  (value, path, issues) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) issues.push({ path, message: `expected an integer ≥ ${min}` });
  };
const oneOf =
  (allowed: ReadonlySet<string>): Checker =>
  (value, path, issues) => {
    if (typeof value !== "string" || !allowed.has(value)) issues.push({ path, message: `unexpected value ${JSON.stringify(value)}` });
  };
const pattern =
  (regex: RegExp, what: string): Checker =>
  (value, path, issues) => {
    if (typeof value !== "string" || !regex.test(value)) issues.push({ path, message: `expected ${what}, got ${JSON.stringify(value)}` });
  };
const node =
  (...types: string[]): Checker =>
  (value, path, issues) => {
    if (!isObject(value)) {
      issues.push({ path, message: `expected a ${types.join(" | ")} object` });
      return;
    }
    if (typeof value["@type"] !== "string" || !types.includes(value["@type"])) {
      issues.push({ path, message: `expected @type ${types.join(" | ")}, got ${JSON.stringify(value["@type"])}` });
      return;
    }
    validateNode(value, path, issues);
  };
const either =
  (...checkers: Checker[]): Checker =>
  (value, path, issues) => {
    const attempts = checkers.map((checker) => {
      const found: JsonLdIssue[] = [];
      checker(value, path, found);
      return found;
    });
    if (!attempts.some((found) => found.length === 0)) {
      const reasons = attempts.map((found) => found.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
      issues.push({ path, message: `matches none of the allowed forms (${reasons.join(" | ")})` });
    }
  };
const list =
  (item: Checker, options: { allowSingle?: boolean } = {}): Checker =>
  (value, path, issues) => {
    if (!Array.isArray(value)) {
      if (options.allowSingle) item(value, path, issues);
      else issues.push({ path, message: "expected an array" });
      return;
    }
    if (value.length === 0) issues.push({ path, message: "expected a non-empty array" });
    value.forEach((entry, index) => item(entry, `${path}[${index}]`, issues));
  };
const reference: Checker = (value, path, issues) => {
  if (!isObject(value) || Object.keys(value).length !== 1 || !absoluteUrl(value["@id"])) issues.push({ path, message: "expected an {@id} reference with an absolute URL" });
};

function checkPositions(items: unknown, path: string, issues: JsonLdIssue[]): Record<string, unknown>[] {
  if (!Array.isArray(items)) return [];
  const entries = items.filter(isObject);
  entries.forEach((entry, index) => {
    if (entry.position !== index + 1) issues.push({ path: `${path}[${index}].position`, message: `expected position ${index + 1}, got ${JSON.stringify(entry.position)}` });
  });
  return entries;
}

const SPECS: Record<string, TypeSpec> = {
  Organization: {
    properties: { "@id": url, name: text, url, logo: either(url, node("ImageObject")), sameAs: list(url, { allowSingle: true }) },
    required: ["name"],
    rules: (organization, path, issues) => {
      // The site's own organization (it has an @id); a seller inside an Offer only needs a name.
      if (organization["@id"] !== undefined && organization.url === undefined) issues.push({ path: `${path}.url`, message: "required on the site organization" });
    },
  },
  ImageObject: {
    properties: { url, width: integer(112), height: integer(112), caption: text },
    required: ["url"],
  },
  WebSite: {
    properties: { "@id": url, name: text, url, inLanguage: pattern(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "a BCP 47 language tag"), publisher: either(reference, node("Organization")), potentialAction: node("SearchAction") },
    required: ["name", "url"],
    rules: (website, path, issues) => {
      const action = website.potentialAction;
      if (!isObject(action)) return;
      const target = isObject(action.target) ? action.target.urlTemplate : action.target;
      const siteOrigin = absoluteUrl(website.url)?.origin;
      const targetOrigin = typeof target === "string" ? absoluteUrl(target.replace(/\{[^}]*\}/g, "x"))?.origin : undefined;
      if (siteOrigin && targetOrigin && siteOrigin !== targetOrigin) issues.push({ path: `${path}.potentialAction`, message: "the search URL must be on the site's origin" });
    },
  },
  SearchAction: {
    properties: { target: either(url, node("EntryPoint")), "query-input": pattern(/^required name=[A-Za-z_][A-Za-z0-9_]*$/, '"required name=<placeholder>"') },
    required: ["target", "query-input"],
    rules: (action, path, issues) => {
      const template = isObject(action.target) ? action.target.urlTemplate : action.target;
      const name = typeof action["query-input"] === "string" ? /name=([A-Za-z0-9_]+)/.exec(action["query-input"])?.[1] : undefined;
      if (typeof template !== "string" || !name || !template.includes(`{${name}}`)) issues.push({ path, message: "the urlTemplate must contain the query-input placeholder" });
    },
  },
  EntryPoint: {
    properties: {
      urlTemplate: (value, path, issues) => {
        if (typeof value !== "string" || !absoluteUrl(value.replace(/\{[^}]*\}/g, "x"))) issues.push({ path, message: "expected an absolute URL template" });
      },
    },
    required: ["urlTemplate"],
  },
  BreadcrumbList: {
    properties: { itemListElement: list(node("ListItem")) },
    required: ["itemListElement"],
    rules: (breadcrumbs, path, issues) => {
      const entries = checkPositions(breadcrumbs.itemListElement, `${path}.itemListElement`, issues);
      if (entries.length < 2) issues.push({ path: `${path}.itemListElement`, message: "Google recommends at least two breadcrumbs" });
      entries.forEach((entry, index) => {
        const entryPath = `${path}.itemListElement[${index}]`;
        if (entry.name === undefined) issues.push({ path: `${entryPath}.name`, message: "required" });
        if (entry.item === undefined && index < entries.length - 1) issues.push({ path: `${entryPath}.item`, message: "required (all but the last breadcrumb)" });
        if (entry.url !== undefined) issues.push({ path: `${entryPath}.url`, message: "breadcrumbs link with item, not url" });
      });
    },
  },
  ItemList: {
    properties: { itemListElement: list(node("ListItem")), name: text, numberOfItems: integer(0) },
    required: ["itemListElement"],
    rules: (itemList, path, issues) => {
      const entries = checkPositions(itemList.itemListElement, `${path}.itemListElement`, issues);
      const origins = new Set<string>();
      entries.forEach((entry, index) => {
        const entryUrl = absoluteUrl(entry.url);
        if (!entryUrl) issues.push({ path: `${path}.itemListElement[${index}].url`, message: "summary-page items need an absolute url" });
        else origins.add(entryUrl.origin);
      });
      if (origins.size > 1) issues.push({ path, message: "all items must be on the same origin" });
      if (typeof itemList.numberOfItems === "number" && itemList.numberOfItems !== entries.length) issues.push({ path: `${path}.numberOfItems`, message: "does not match itemListElement" });
    },
  },
  ListItem: {
    properties: { position: integer(1), name: text, item: url, url },
    required: ["position"],
  },
  Product: {
    properties: {
      "@id": url,
      url,
      name: text,
      image: list(url, { allowSingle: true }),
      description: text,
      sku: text,
      gtin: text,
      mpn: text,
      category: text,
      brand: node("Brand"),
      offers: list(node("Offer", "AggregateOffer"), { allowSingle: true }),
      aggregateRating: node("AggregateRating"),
      review: list(node("Review"), { allowSingle: true }),
    },
    required: ["name", "image"],
    rules: (product, path, issues) => {
      if (product.offers === undefined && product.review === undefined && product.aggregateRating === undefined) {
        issues.push({ path, message: "Google requires offers, review or aggregateRating" });
      }
    },
  },
  Brand: { properties: { name: text }, required: ["name"] },
  Offer: {
    properties: {
      url,
      price: number(0),
      priceCurrency: pattern(/^[A-Z]{3}$/, "an ISO 4217 code"),
      availability: oneOf(AVAILABILITY),
      itemCondition: oneOf(CONDITION),
      priceValidUntil: pattern(/^\d{4}-\d{2}-\d{2}/, "an ISO 8601 date"),
      seller: node("Organization", "Person"),
    },
    required: ["price", "priceCurrency"],
  },
  AggregateRating: {
    properties: { ratingValue: number(0), reviewCount: integer(1), ratingCount: integer(1), bestRating: number(0), worstRating: number(0) },
    required: ["ratingValue"],
    rules: (rating, path, issues) => {
      if (rating.reviewCount === undefined && rating.ratingCount === undefined) issues.push({ path, message: "reviewCount or ratingCount is required" });
      const best = typeof rating.bestRating === "number" ? rating.bestRating : 5;
      const worst = typeof rating.worstRating === "number" ? rating.worstRating : 1;
      if (typeof rating.ratingValue === "number" && (rating.ratingValue < worst || rating.ratingValue > best)) {
        issues.push({ path: `${path}.ratingValue`, message: `must lie within ${worst}…${best}` });
      }
    },
  },
  Person: { properties: { name: text }, required: ["name"] },
};

function checkNoNulls(value: unknown, path: string, issues: JsonLdIssue[]): void {
  if (value === null) issues.push({ path, message: "null value (leave the property out instead)" });
  else if (Array.isArray(value)) value.forEach((entry, index) => checkNoNulls(entry, `${path}[${index}]`, issues));
  else if (isObject(value)) for (const [key, entry] of Object.entries(value)) checkNoNulls(entry, `${path}.${key}`, issues);
}

function validateNode(value: Record<string, unknown>, path: string, issues: JsonLdIssue[]): void {
  const type = value["@type"];
  const spec = typeof type === "string" ? SPECS[type] : undefined;
  if (!spec) {
    issues.push({ path, message: `unknown @type ${JSON.stringify(type)}` });
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key === "@type" || key === "@context") continue;
    const checker = spec.properties[key];
    if (!checker) issues.push({ path: `${path}.${key}`, message: `property not expected on ${type}` });
    else checker(entry, `${path}.${key}`, issues);
  }
  for (const key of spec.required ?? []) if (value[key] === undefined) issues.push({ path: `${path}.${key}`, message: `required on ${type}` });
  spec.rules?.(value, path, issues);
}

/** Issues of one JSON-LD document (an object with @context and @type or @graph); [] when valid. */
export function validateJsonLd(document: unknown): JsonLdIssue[] {
  const issues: JsonLdIssue[] = [];
  checkNoNulls(document, "$", issues);
  if (!isObject(document)) return [{ path: "$", message: "expected an object" }];
  if (document["@context"] !== SCHEMA_CONTEXT) issues.push({ path: "$.@context", message: `expected "${SCHEMA_CONTEXT}"` });
  if (Array.isArray(document["@graph"])) {
    for (const key of Object.keys(document)) if (key !== "@context" && key !== "@graph") issues.push({ path: `$.${key}`, message: "not expected next to @graph" });
    if (document["@graph"].length === 0) issues.push({ path: "$.@graph", message: "empty graph" });
    document["@graph"].forEach((entry, index) => {
      if (isObject(entry)) validateNode(entry, `$.@graph[${index}]`, issues);
      else issues.push({ path: `$.@graph[${index}]`, message: "expected an object" });
    });
  } else {
    validateNode(document, "$", issues);
  }
  return issues;
}

/** The @type of every top-level node of a document (graph members included). */
export function jsonLdTypes(document: unknown): string[] {
  if (!isObject(document)) return [];
  const nodes = Array.isArray(document["@graph"]) ? document["@graph"] : [document];
  return nodes.filter(isObject).map((entry) => String(entry["@type"]));
}
