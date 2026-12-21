import React from 'react';
import {useArtworkSet} from '../services/artwork';
import {resolveFinanceArtwork} from './financeArtworkSlots';

type Props = {slot?: string; className?: string; artwork?: string; children?: React.ReactNode};

/** Subscribe at the leaf, so cached rows and memoized card models never retain a pack. */
export function FinanceArtwork(props: Props) {
  const src = resolveFinanceArtwork(useArtworkSet(), props.slot);
  return src ? <React.Fragment key={src}><PackImage {...props} src={src}/></React.Fragment> : <>{props.children}</>;
}

// A failed decode belongs to this image only. Swapping or removing a pack resets it.
function PackImage({src,slot,className,artwork,children}: Props & {src:string}) {
  const [failed,setFailed] = React.useState(false);
  return failed ? <>{children}</> :
    <img data-artwork-slot={slot} className={className} data-artwork={artwork} src={src}
      alt="" aria-hidden="true" draggable={false} onError={()=>setFailed(true)}/>;
}
