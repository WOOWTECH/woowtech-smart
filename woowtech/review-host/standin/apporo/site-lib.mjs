// STAND-IN for CI only: the Dockerfile checks that site-lib.mjs exports prepareSiteReview().
// Not the Apporo integrator toolkit; it does nothing.
export function prepareSiteReview() {
  return { standIn: true };
}
