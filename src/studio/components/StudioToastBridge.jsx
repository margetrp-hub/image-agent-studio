import React, { useEffect, useState } from 'react';
import { getStudioToasts, subscribeStudioToasts } from '../util/toastBus.js';

const LazyStudioToastHost = React.lazy(() => import('./StudioToastHost.jsx').then((module) => ({
  default: module.StudioToastHost
})));

export function StudioToastBridge({ t }) {
  const [items, setItems] = useState(() => getStudioToasts());
  const [activated, setActivated] = useState(() => getStudioToasts().length > 0);

  useEffect(() => subscribeStudioToasts((next) => {
    setItems(next);
    if (next.length > 0) setActivated(true);
  }), []);

  if (!activated) return null;
  return (
    <React.Suspense fallback={null}>
      <LazyStudioToastHost items={items} t={t} />
    </React.Suspense>
  );
}
