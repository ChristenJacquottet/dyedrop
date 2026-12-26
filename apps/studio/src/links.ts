// The URL contract between the landing page and Studio. Both are served from one static
// index.html, so each link is a query on the current path and works under any base path.

export const DEMO_PRODUCTS = [
  { id: 'radio', label: 'Radio' },
  { id: 'sneaker', label: 'Trail Runner' },
  { id: 'bottle', label: 'Matte Bottle' },
] as const;

export type DemoSlug = (typeof DEMO_PRODUCTS)[number]['id'];

export interface StudioQuery {
  dropMode: boolean;
  demoSlug: DemoSlug;
  colorwayId: string | null;
  forceLite: boolean;
  /** Ask for a local .ply or .spz as soon as Studio opens. */
  askFile: boolean;
}

/** Any of these opens Studio. The bare address, or unrelated parameters, open the landing page. */
const STUDIO_PARAMS = ['product', 'drop', 'c', 'colorway', 'lite', 'import'];

export const LANDING_HREF = './';
export const IMPORT_HREF = '?import=1';

export function studioHref(product: DemoSlug, colorwayId?: string): string {
  return `?${new URLSearchParams({ product, ...(colorwayId ? { c: colorwayId } : {}) })}`;
}

export function opensStudio(search: string): boolean {
  const params = new URLSearchParams(search);
  return STUDIO_PARAMS.some((name) => params.has(name));
}

/** Links published before the radio existed may omit or misspell the product. They keep opening the sneaker. */
function normalizeDemoSlug(raw: string | null): DemoSlug {
  return DEMO_PRODUCTS.find((product) => product.id === raw)?.id ?? 'sneaker';
}

export function readStudioQuery(search: string): StudioQuery {
  const params = new URLSearchParams(search);
  const drop = params.get('drop');
  return {
    dropMode: drop !== null,
    demoSlug: normalizeDemoSlug(drop ?? params.get('product')),
    colorwayId: params.get('c') ?? params.get('colorway'),
    forceLite: params.get('lite') === '1',
    askFile: drop === null && params.get('import') === '1',
  };
}
