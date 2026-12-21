// A public file by a path that works wherever the page is served from: the dev server at the root of its origin,
// or the front end alone on GitHub Pages, under the repository's directory (vite build --base ./).
export const assetUrl = (path: string) => {
  const base = import.meta.env.BASE_URL;
  return (base.endsWith("/") ? base : `${base}/`) + path.replace(/^\/+/, "");
};
