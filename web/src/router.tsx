import { lazy, type ReactNode } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import App from './App.tsx';
import { installNavDirection } from './transitions.ts';
import { ROUTES } from './nav.ts';
import Home from './pages/Home.tsx';
import Order from './pages/Order.tsx';
const Preview = lazy(() => import('./pages/Preview.tsx')); // keeps pdfjs out of the entry bundle
const Invoice = lazy(() => import('./pages/Invoice.tsx'));
const History = lazy(() => import('./pages/History.tsx'));
const Settings = lazy(() => import('./pages/Settings.tsx'));

const ELEMENTS = {
  '/': <Home />,
  '/bestelling/:platform/:orderId': <Order />,
  '/bestelling/:platform/:orderId/voorbeeld': <Preview />,
  '/factuur/:number': <Invoice />,
  '/historie': <History />,
  '/instellingen': <Settings />,
} satisfies Record<(typeof ROUTES)[number]['path'], ReactNode>;

export const router = createBrowserRouter([{
  element: <App />,
  errorElement: (
    <div className="page space-y-4 pt-[calc(env(safe-area-inset-top)+1.5rem)]">
      <p className="text-err">Er ging iets mis.</p>
      <button className="btn-primary" onClick={() => location.reload()}>Opnieuw laden</button>
    </div>
  ),
  children: [
    ...ROUTES.map((r) => ({ path: r.path, element: ELEMENTS[r.path] })),
    { path: '*', element: <p>Pagina niet gevonden.</p> },
  ],
}]);

// Before RouterProvider mounts, so our subscriber runs before its startViewTransition.
installNavDirection(router, document.documentElement);
