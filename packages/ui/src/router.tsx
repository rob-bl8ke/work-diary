import {
  createRootRoute,
  Link,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from '@tanstack/react-router';
import { parseFilters } from './filters';
import { Shell } from './Shell';

const rootRoute = createRootRoute({
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: parseFilters,
  component: () => (
    <section className="zone" aria-label="Library">
      <h1>Library</h1>
    </section>
  ),
});

const documentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/entries/$slug',
  // Carries the library filters so returning to the library restores the same view.
  validateSearch: parseFilters,
  component: function DocumentZone() {
    const { slug } = documentRoute.useParams();
    return (
      <section className="zone" aria-label="Document">
        <Link to="/" search={(filters) => filters} className="zone-back">
          Library
        </Link>
        <h1>{slug}</h1>
      </section>
    );
  },
});

const routeTree = rootRoute.addChildren([libraryRoute, documentRoute]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
