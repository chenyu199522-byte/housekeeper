import React from 'react';
import {useArtworkLibrary} from '../services/artwork';
import {issuerURL} from './issuerCards';
import {resolveFinanceArtwork} from './financeArtworkSlots';

type Props = {slot?: string; className?: string; artwork?: string; children?: React.ReactNode};

/** Subscribe at the leaf, so cached rows and memoized card models never retain a pack. */
export function FinanceArtwork(props: Props) {
  const {assets,packs,active}=useArtworkLibrary();
  const builtin=issuerURL(props.slot);
  // The original classic pack used decorative lions in place of bank cards.
  // Keep its other images, and respect explicitly installed replacement packs.
  const legacy=props.slot?.startsWith('card.') && packs.some(p=>p.key===active&&p.id==='personal-classic'&&p.version==='1.0.0');
  const src=legacy?undefined:resolveFinanceArtwork(assets,props.slot);
  const image=builtin?<React.Fragment key={builtin}><PackImage {...props} src={builtin} issuer/></React.Fragment>:props.children;
  return src?<React.Fragment key={src}><PackImage {...props} src={src}>{image}</PackImage></React.Fragment>:<>{image}</>;
}

// A failed decode belongs to this image only. Swapping or removing a pack resets it.
function PackImage({src,slot,className,artwork,children,issuer}: Props & {src:string;issuer?:boolean}) {
  const [failed,setFailed] = React.useState(false);
  return failed ? <>{children}</> :
    <img data-artwork-slot={issuer?undefined:slot} data-issuer-card={issuer?slot:undefined} className={className} data-artwork={artwork} src={src}
      alt="" aria-hidden="true" draggable={false} onError={()=>setFailed(true)}/>;
}
