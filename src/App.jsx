import { useState } from 'react';
import { StoreProvider, useStore } from './data/store.jsx';
import TokenGate from './components/TokenGate.jsx';
import Home from './views/Home.jsx';
import Calendar from './views/Calendar.jsx';
import SubscriptionDetail from './views/SubscriptionDetail.jsx';
import AddSubscription from './views/AddSubscription.jsx';
import { API_URL } from './api/client.js';

/**
 * State-based routing, as in the Qaza tracker.
 *
 * This is a deployment decision, not inertia: with no client-side URL paths there's
 * no GitHub Pages SPA 404-redirect hack to maintain. The cost is no deep links and
 * no browser back button in iOS standalone, so every subview carries its own Back.
 */
function Router() {
  const { token, url, signIn } = useStore();
  const [route, setRoute] = useState({ name: 'home' });

  if (!token || !url) {
    return <TokenGate initialUrl={url || API_URL} onSubmit={signIn} />;
  }

  const home = () => setRoute({ name: 'home' });

  switch (route.name) {
    case 'calendar':
      return (
        <Calendar
          onBack={home}
          onOpenSubscription={(id, date) => setRoute({ name: 'detail', id, focusDate: date })}
        />
      );

    case 'detail':
      return <SubscriptionDetail id={route.id} focusDate={route.focusDate} onBack={home} />;

    case 'add':
      return <AddSubscription onBack={home} />;

    default:
      return (
        <Home
          onOpenCalendar={() => setRoute({ name: 'calendar' })}
          onOpenSubscription={(id, date) => setRoute({ name: 'detail', id, focusDate: date })}
          onAdd={() => setRoute({ name: 'add' })}
        />
      );
  }
}

export default function App() {
  return (
    <StoreProvider>
      <Router />
    </StoreProvider>
  );
}
