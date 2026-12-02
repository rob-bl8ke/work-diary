import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
} from '@tanstack/react-router';
import { parseFilters } from './filters';
import { Document } from './Document';
import { Library } from './Library';
import { Settings } from './Settings';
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
  component: function LibraryZone() {
    const filters = libraryRoute.useSearch();
    const navigate = libraryRoute.useNavigate();
    return (
      <Library
        filters={filters}
        onFiltersChange={(update) => void navigate({ search: update, replace: true })}
      />
    );
  },
});

const documentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/entries/$slug',
  // Carries the library filters so returning to the library restores the same view.
  validateSearch: parseFilters,
  component: function DocumentZone() {
    const { slug } = documentRoute.useParams();
    return <Document slug={slug} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: Settings,
});

const routeTree = rootRoute.addChildren([libraryRoute, documentRoute, settingsRoute]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, history });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
