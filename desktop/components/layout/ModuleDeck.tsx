import React, {Activity, memo, useState} from 'react';
import {createPortal} from 'react-dom';
import type {User} from '../../types';
import {loaderForRoute, modulesService} from '../../services/modules';
import {peekNavigation, type NavigationRequest} from '../../services/navigation';
import {storageGeneration} from '../../services/storage';
import {useProtection} from '../Protection';
import {PageOverlays} from './pageOverlays';

// All built-in destinations, including the demo guide. Never pre-render an
// unvisited page or keep a history of individual records / editor instances.
const limit = 10;
type Page = React.ComponentType<{user: User}>;
type Props = React.PropsWithChildren<{
  route: string; page: Page; user: User; day: string; fromWork: boolean;
}>;
type Visit = ReturnType<typeof createVisit>;

function createVisit(props: Props, id: number) {
  const root = document.createElement('div');
  const overlays = document.createElement('div');
  root.style.display = overlays.style.display = 'contents';
  root.dataset.hkModule = props.route;
  // Ref attachment runs before this visit's page layout effects (measurement,
  // focus, showModal). Detach both roots together on Activity hide/unmount.
  const attach = (anchor: HTMLSpanElement | null) => {
    if (!anchor) return;
    anchor.after(root);
    document.body.append(overlays);
    return () => { root.remove(); overlays.remove(); };
  };
  return {
    ...props, id, root, overlays, attach, loader: loaderForRoute(props.route),
    revision: storageGeneration(),
  };
}

function canResume(visit: Visit, props: Props, revision: number | undefined) {
  // No revision is available in the legacy storage fallback. Never reinstate a
  // snapshot which may have missed a DB write while its listeners were off.
  if (revision === undefined || visit.revision !== revision || visit.user !== props.user ||
      visit.day !== props.day || visit.fromWork || visit.loader !== loaderForRoute(visit.route) ||
      !modulesService.isRouteAccessible(props.user, visit.route)) return false;
  // Cross-page jumps initialise the target from a navigation descriptor.
  if (visit.route === props.route && (props.fromWork || visit.page !== props.page ||
      peekNavigation(props.route as NavigationRequest['page']))) return false;
  if (visit.route !== props.route && !visit.root.isConnected) return true;
  // A page with a live dialog or a layout edit should retain the old unmount
  // semantics, never replay a confirmation or a half-finished save on return.
  return !visit.overlays.querySelector(':scope > :not(dialog), dialog[open]') &&
    !visit.root.querySelector('dialog[open], [aria-modal=true], [data-studio-editing], [data-page-error]');
}

// Activity disconnects effects. Physically parking the DOM also keeps old
// dialogs, ids, styles, :has selectors and assistant queries out of this page.
const ParkablePage = memo(function ParkablePage({visit}: {visit: Visit}) {
  return <>
    <span hidden ref={visit.attach}/>
    {createPortal(<PageOverlays.Provider value={visit.overlays}>
      {visit.children}
    </PageOverlays.Provider>, visit.root)}
  </>;
});

export default function ModuleDeck(props: Props) {
  const access = useProtection();
  const locked = !!(access?.locked || access?.migrating || access?.damaged);
  const [{current, past, serial}, setDeck] = useState(() => ({
    current: createVisit(props, 1), past: [] as Visit[], serial: 1,
  }));
  if (current.route !== props.route || current.page !== props.page) {
    const revision = storageGeneration();
    const reusable = locked ? [] : [...past, current].filter(v => canResume(v, props, revision));
    const match = reusable.find(v => v.route === props.route);
    setDeck({
      current: match ?? createVisit(props, serial + 1),
      past: reusable.filter(v => v !== match).slice(1 - limit),
      serial: serial + 1,
    });
    return null;
  }
  if (current.user !== props.user || current.day !== props.day || current.fromWork !== props.fromWork || (locked && past.length)) {
    // Update the live editor in place. No cached page survives a lock or a
    // profile/settings change. The parent also keys the deck by profile id.
    setDeck({current: {...current, ...props}, past: [], serial});
    return null;
  }
  return [...past, current].map(visit =>
    <Activity key={visit.id} mode={visit === current ? 'visible' : 'hidden'}>
      <ParkablePage visit={visit}/>
    </Activity>);
}
