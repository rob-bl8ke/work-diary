import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  useMatch,
  type RouterHistory,
} from '@tanstack/react-router';
import { useState } from 'react';
import { ContextDrawer, DrawerContext } from './ContextDrawer';
import { parseFilters } from './filters';
import { GuidanceDrafts } from './Guidance';
import { Document } from './Document';
import { Library } from './Library';
import { OpenDraftProvider } from './openDraft';
import { Settings } from './Settings';
import { Shell } from './Shell';

const rootRoute = createRootRoute({
  component: function Root() {
    // The drawer belongs to the document zone but is laid out by the shell around it.
    const slug = useMatch({ from: documentRoute.id, shouldThrow: false })?.params.slug;
    const [open, setOpen] = useState(true);
    const showDrawer = slug !== undefined && open;
    return (
      <DrawerContext.Provider value={{ open: showDrawer, setOpen }}>
        <GuidanceDrafts slug={slug} onAsk={() => setOpen(true)}>
          <OpenDraftProvider>
            <Shell drawer={showDrawer ? <ContextDrawer slug={slug} /> : undefined}>
              <Outlet />
            </Shell>
          </OpenDraftProvider>
        </GuidanceDrafts>
      </DrawerContext.Provider>
    );
  },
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
    // Keyed so that moving to another entry (say, from the drawer) drops the editing state.
    return <Document key={slug} slug={slug} />;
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
