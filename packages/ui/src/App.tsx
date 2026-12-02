import { RouterProvider } from '@tanstack/react-router';
import { createAppQueryClient, Providers } from './providers';
import { createAppRouter } from './router';

const queryClient = createAppQueryClient();
const router = createAppRouter();

export function App() {
  return (
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>
  );
}
