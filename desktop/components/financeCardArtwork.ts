// Local vector faces by YU for Housekeeper. Keep the legacy artwork identifiers
// so existing layouts and display choices still select the same palette.
// Only the fixed labels below are drawn here. Account names stay in React.
function face(base:string, glow:string, angle:number, label='') {
  const bands = [72,96,121,149,181,219].map((r,i) =>
    `<circle cx="0" cy="0" r="${r}" fill="none" stroke="white" stroke-width="${i === 2 ? 4 : 1.5}" opacity="${i === 2 ? 0.38 : 0.17}"/>`
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
    <defs>
      <linearGradient id="tone" x1=".15" x2=".95" y1=".85" y2=".1"><stop stop-color="${base}"/><stop offset="1" stop-color="${glow}"/></linearGradient>
      <linearGradient id="shadow" x2="0" y2="1"><stop stop-opacity="0"/><stop offset="1" stop-opacity=".29"/></linearGradient>
    </defs>
    <rect width="480" height="300" fill="url(#tone)"/>
    <g transform="translate(376 128) rotate(${angle})">
      <rect x="-94" y="-390" width="176" height="800" rx="88" fill="white" opacity=".1"/>
      <rect x="110" y="-390" width="170" height="800" rx="85" fill="white" opacity=".09"/>
      <g transform="scale(.8 1.34)">${bands}</g>
    </g>
    <rect width="480" height="300" fill="url(#shadow)"/>
    <g fill="white"><rect x="36" y="36" width="42" height="8" rx="4" opacity=".95"/><rect x="88" y="36" width="18" height="8" rx="4" opacity=".5"/></g>
    ${label ? `<text x="32" y="133" fill="white" font-family="system-ui,sans-serif" font-weight="600" font-size="${label.length > 7 ? 51 : 58}">${label}</text>` : ''}
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}

export const walletFaces = {
  'lion-blue': face('#10214d','#477cdb',-38),
  'lion-gold': face('#785326','#eabc72',32),
  'lion-red': face('#531833','#d85167',63),
  'lion-purple': face('#3d1858','#a569df',-22),
  'lion-silver': face('#344353','#acbcca',47),
  'lion-black': face('#101420','#525e69',-61),
  'issuer-current': face('#3c225a','#c671a2',40,'Current'),
  'issuer-paypal': face('#193264','#447cc4',-49,'PayPal'),
  'issuer-venmo': face('#105575','#449eb6',61,'Venmo'),
  'issuer-onepay': face('#195261','#479fad',13,'OnePay'),
  'issuer-walmart': face('#2c4763','#87b1cc',-42),
  'issuer-pnc': face('#763d24','#c68558',-23,'PNC'),
  'issuer-usbank': face('#2a3255','#5c7aa2',43,'U.S. Bank'),
  'issuer-varo': face('#48336a','#956bc6',55,'Varo'),
  'issuer-citi': face('#173b5f','#47829e',-42,'Citi'),
  'issuer-spruce': face('#0f433b','#549b78',32,'Spruce'),
};
export const productFaces = {
  amex: face('#734928','#d5a656',-48,'Gold'),
  sapphire: face('#0f2d4a','#437db4',37,'Sapphire'),
};
