import {
  createRootRoute,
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
  component: function DocumentZone() {
    const { slug } = documentRoute.useParams();
    return (
      <section className="zone" aria-label="Document">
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
