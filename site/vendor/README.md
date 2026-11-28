# Vendored third-party files

| File | Package | Version | License | Source |
|---|---|---|---|---|
| `chart.umd.min.js` | [Chart.js](https://www.chartjs.org/) | 4.6.2 | MIT | `https://registry.npmjs.org/chart.js/-/chart.js-4.6.2.tgz` → `package/dist/chart.umd.min.js` |

Verification (done when vendoring):

- npm tarball integrity: `sha512-xachB+pPHjp0syJi7llUBA1w3kMYl6NF3o7eVrvjnWCT+IB2zMaF2pX5UYDiwbbfsioFEIRnAjreNOMsGj5TIA==` (matches the npm registry `dist.integrity`)
- the vendored file is byte-identical to `package/dist/chart.umd.min.js` from that tarball (212,619 bytes)
- SRI used in `site/index.html`: `sha384-wFIO1nJgUOP2XDesMi2Xqyej8+jLnzOfBrJbdvz7Pp+UI88xOiL08fKFupi2KqR0`

`scripts/check-site.mjs` recomputes the SRI hash of every local script with an `integrity` attribute, so an
update must change the file and the `integrity` attribute together.
