// Top views in metres. References: manufacturer's Airport Planning manuals
// Section 2.2 general dimensions (links below). Nose at x=0, positive y to port.
// Use a common wing station for stretches. Local contours, surface details
// and wingtip devices are illustrations, not survey data for a specific tail.
const boeing = file => 'https://www.boeing.com/content/dam/boeing/v2/airports/acaps/'+file+'.pdf';
const airbus = file => 'https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/'+file+'.pdf';
const ng = boeing('737NG_REV_C');
const max = boeing('737MAX_RevK');
const dream = boeing('787');
const classic = boeing('777-200-200ER-300_Rev_E');
const seven = boeing('757_Rev_H');
const wide = boeing('767_REV_K');

function frame(source, family, length, span, station, tip) {
  return {source, family, length, span, station, tip};
}
export const airframes = {
  a319: frame(airbus('2023-02/Airbus-techdata-AC_A319_0322%20%281%29'),'A32',33.84,34.1,9.52,'fence'),
  a320: frame(airbus('2025-07/AC_A320_20250715'),'A32',37.57,34.1,11.12,'fence'),
  a321neo: frame(airbus('2025-07/AC_A321_20250715'),'A32',44.51,35.8,15.39,'sharklet'),
  '737-700': frame(ng,'737',33.63,35.8,10.36,'blended'),
  '737-800': frame(ng,'737',39.47,35.8,13.36,'blended'),
  '737-900': frame(ng,'737',42.11,35.8,14.73,'blended'),
  '737-900er': frame(ng,'737',42.11,35.8,14.73,'blended'),
  '737-max-8': frame(max,'737',39.47,35.92,13.36,'split'),
  '737-max-9': frame(max,'737',42.11,35.92,14.94,'split'),
  '757-200': frame(seven,'757',47.32,41.1,16.61,'blended'),
  '757-300': frame(seven,'757',54.43,41.1,20.68,'blended'),
  '767-300er': frame(wide,'767',54.94,50.9,18.54,'blended'),
  '767-400er': frame(wide,'767',61.37,51.92,21.90,'rake'),
  '777-200': frame(classic,'777',63.73,60.93,20.22,'square'),
  '777-200er': frame(classic,'777',63.73,60.93,20.22,'square'),
  '777-300er': frame('https://www.boeing.com/content/dam/boeing/boeingdotcom/commercial/airports/acaps/777_2lr_3er_f.pdf','777',73.86,64.8,25.76,'rake'),
  '787-8-dreamliner': frame(dream,'787',56.72,60.12,17.76,'rake'),
  '787-9-dreamliner': frame(dream,'787',62.81,60.12,20.8,'rake'),
  '787-10-dreamliner': frame(dream,'787',68.30,60.12,23.85,'rake'),
};

// Half wings start inside the body. Chord break, flap track fairings,
// inboard trailing edge and control hinge lines are specific to the wing.
// tail = [semi-span, root LE, root TE, tip LE, tip TE] measured from aft.
// engine = [lateral station, diameter, length, inlet offset].
const profiles = {
  A32: {
    width:3.95, nose:5.2, cabin:4.55, aft:6.3, tail:[6.225,7.75,3.5,3.44,2.09],
    engine:[5.75,2.18,4.36,0],
    wing:'M.45 1.3 9.1 16.93', back:'10.64 16.93 L8.51 6.13 8.57 4.9 9.55 1.4Z',
    hinges:'M1.44 1.6 9.37 16.7M7.23 1.7 7.19 6.1 10.22 16.8M7.21 6.1H8.51M8.66 11.24H9.53',
    tracks:[[8.58,4.32],[8.98,8.55],[9.7,12.12]],
  },
  737: {
    width:3.76, nose:5.7, cabin:4.35, aft:6.65, tail:[7.175,8.06,3.6,2.86,1.49],
    engine:[4.83,2.1,4.23,0],
    wing:'M.42 1.3 9.59 16.93', back:'11.16 16.93 L8.25 6.24 8.49 4.8 9.15 1.3Z',
    hinges:'M1.49 1.65 9.88 16.9M6.98 1.6 6.99 6.18 10.76 16.85M7 6.19H8.24M9.05 12H9.81',
    tracks:[[8.51,4.2],[8.71,7.95],[9.65,11.4]],
  },
  757: {
    width:3.76, nose:5.1, cabin:4.6, aft:6.82, tail:[7.605,7.73,2.98,2.36,.84],
    engine:[6.48,2.56,5.15,0],
    wing:'M1.16 1.3 10.76 18.74', back:'12.51 18.74 L9.68 7.24 9.77 4.72 10.25 1.3Z',
    hinges:'M2.47 1.6 11.02 18.61M8.02 1.5 8.14 7.22 12.03 18.64M8.14 7.22H9.68M10.27 13.46H11.22',
    tracks:[[9.83,4.37],[10.22,9.4],[11.16,13.35]],
  },
  767: {
    width:5.03, nose:6.5, cabin:5.92, aft:8.33, tail:[9.31,10.3,4.3,3.56,1.6],
    engine:[7.92,3.04,5.41,0],
    wing:'M.48 1.65 13.46 23.37', back:'15.63 23.37 L12.38 9.49 12.53 6.9 13.66 1.65Z',
    hinges:'M1.94 2 13.82 23.14M10.25 1.98 10.4 9.44 14.99 23.24M10.42 9.44H12.39M12.76 16.44H14',
    tracks:[[12.9,5.27],[12.96,12],[14.01,16.6],[14.75,19.6]],
  },
  777: {
    width:6.2, nose:8.1, cabin:6.48, aft:10, tail:[10.765,11.3,4.3,3.47,1.21],
    engine:[9.61,3.81,7.35,0],
    wing:'M-.31 2 19.35 29.96', back:'21.69 29.96 L15.15 11.84 15.25 9.44 16.84 2Z',
    hinges:'M1.56 2.6 19.69 29.86M12.43 2.5 12.56 11.87 21 29.8M12.58 11.86H15.17M17.41 22.27H18.92',
    tracks:[[15.93,6.26],[15.54,12.9],[17.26,17.74],[18.94,22.4],[20.37,26.33]],
  },
  787: {
    width:5.77, nose:8, cabin:6.48, aft:9.24, tail:[9.905,10.46,3.86,3.05,1.12],
    engine:[9.71,3.7,6.57,0],
    wing:'M-.47 2 16.7 26.36', back:'19.92 26.36 L14.48 11.16 14.62 8.6 15.79 2Z',
    hinges:'M1.36 2.6 17.49 26.49M11.94 2.6 12.12 11.12 19.4 26.52M12.1 11.1H14.49M16.38 20.16H17.69M18.94 25.6H19.66',
    tracks:[[14.99,6.55],[14.82,12.1],[16.23,16.1],[17.71,20.23],[19.08,24.02]],
  },
};

function tipPath({family,tip,span}) {
  const y=span/2;
  if (family==='787') return 'Q19.47 29.99 22.56 30.06L22.6 29.99Q21.2 29.19';
  if (family==='777') return tip==='rake'?'Q21.7 32.35 22.74 32.4L23.35 32.4Q22.33 31.3':'L19.72 30.465H21.84L';
  if (family==='767' && tip==='rake') return 'Q16.35 25.76 18.64 25.96L18.82 25.9Q16.83 24.69';
  if (tip==='fence') return 'L9.13 17.05H10.87L';
  if (tip==='sharklet') return 'Q9.63 17.87 11.91 17.9L12.22 17.85Q10.77 17.37';
  if (tip==='split') return 'Q10.31 17.75 11.69 17.96L12.19 17.95 11.61 17.5 12.36 17.47 11.65 17.13L';
  const end={737:12.65,757:14.91,767:18.83}[family];
  return `Q${end-1.36} ${y} ${end-.38} ${y}H${end}L`;
}

// A unit nacelle with intake lip and pylon. Its rear sits under the wing.
function nacelle(frame,profile) {
  const [y,d,l,x] = frame.tip==='split' ? [4.82,2.48,4.47,-.36] :
    frame.tip==='sharklet' ? [5.75,2.63,4.8,-.48] :
    frame.family==='777' && frame.tip==='rake' ? [9.61,4.15,7.5,0] : profile.engine;
  return `<g transform="translate(${x} ${y}) scale(${l} ${d})" stroke-width=".024">
    <path fill="#697e92" d="M.62-.37L.92-.23 1-.04V.04L.92.23.62.37Z"/>
    <path fill="url(#sa-blue)" d="M.02-.41Q.18-.58.67-.425L.74-.33V.33L.67.425Q.18.58.02.41Z"/>
    <path fill="url(#sa-metal)" d="M0-.4Q.025-.45.09-.45V.45Q.025.45 0 .4Z"/>
    <path fill="#e1ecf5" d="M.31 0Q.42-.075.93-.08V.08Q.42.075.31 0"/>
  </g>`;
}

function surfaces(frame, profile) {
  const {station, length} = frame;
  const {wing,back,tracks,hinges,tail:[span,a,b,c,d],width} = profile;
  const track = tracks.map(([x,y]) => `<path transform="translate(${x} ${y}) scale(${width})"
    d="M-.19-.059H.08Q.43 0 .08.059H-.19Z" stroke-width=".018"/>`).join('');
  const cap = tipPath(frame);
  const [x,y] = wing.split(' ').slice(-2);
  const tip = ['rake','square'].includes(frame.tip) ? '' :
    `<path d="M${x} ${y}${cap} ${back.split(' L')[0]}Z" fill="#1d72c5" stroke="none"/>`;
  return `<g transform="translate(${station} 0)">
    ${nacelle(frame,profile)}
    ${track}<path d="${wing}${cap} ${back}"/>${tip}
    <path d="${hinges}" stroke="#8396aa" stroke-width=".085" fill="none"/>
  </g>
  <path d="M${length-a} 0 L${length-c} ${span-.18}l.28 .18H${length-d}L${length-b} 0Z"/>
  <path d="M${length-b-(a-b)*.28} 0L${length-d-(c-d)*.28} ${span-.12}" stroke="#7d92a7" stroke-width=".09"/>`;
}

const gradients = `<defs>
  <linearGradient id="sa-metal" x2="0%" y2="100%">
    <stop stop-color="#91a8be"/><stop offset=".26" stop-color="#f9fdff"/>
    <stop offset=".6" stop-color="#d9e4ed"/><stop offset="1" stop-color="#819bb3"/>
  </linearGradient>
  <linearGradient id="sa-wing" x2="40%" y2="100%">
    <stop stop-color="#fafcff"/><stop offset=".46" stop-color="#b1c4d5"/>
    <stop offset=".86" stop-color="#e0eaf2"/><stop offset="1" stop-color="#b4c6d9"/>
  </linearGradient>
  <linearGradient id="sa-blue" x2="0%" y2="100%">
    <stop stop-color="#074583"/><stop offset=".32" stop-color="#418edc"/>
    <stop offset=".62" stop-color="#145bb4"/><stop offset="1" stop-color="#062d5d"/>
  </linearGradient>
</defs>`;

// Only the cabin overlay uses normalized coordinates. The airframe is always
// drawn at the same scale along both axes, including on small screens.
export function airframeSvg(slug, cabin) {
  const frame=airframes[slug], {family,length,span}=frame;
  const profile=profiles[family], {width,nose,cabin:start,aft}=profile;
  const r=width/2, end=length-aft, cone=length-({737:frame.tip==='split'?.35:1.45,757:.35,777:.78,787:.82}[family] || .12);
  const cheek=family==='737' ? .23 : family==='A32' ? .035 : .11;
  const body=`M0 0C${cheek} -${r*.39} ${nose*.22} -${r} ${nose} -${r}H${end-r}
    C${end+r*.45} -${r} ${cone-r*.77} -.18 ${cone} -.14V.14
    C${cone-r*.77} .18 ${end+r*.45} ${r} ${end-r} ${r}H${nose}
    C${nose*.22} ${r} ${cheek} ${r*.39} 0 0Z`;
  const cockpit=family==='787' ? 'M.64.023Q.66.22.75.32L.97.24.94.026ZM.768.357Q.912.55 1.28.61L1.19.46 1.005.27Z' :
    'M.72.022.84.33.99.24.96.022ZM.86.362 1.08.55 1.17.435 1.01.275ZM1.115.56 1.39.608 1.3.476 1.205.45Z';
  const half=surfaces(frame, profile);
  const unit=length/60;
  return `<svg class="sa-plane" viewBox="-1 -${span/2+1} ${length+2} ${span+2}"
    preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    ${gradients}
    <g data-airframe="" stroke-linejoin="round" stroke="#647c94" stroke-width=".1" fill="url(#sa-wing)">
      ${half}<g transform="scale(1 -1)">${half}</g>
      <path fill="url(#sa-metal)" d="${body}"/>
      <g transform="scale(${r})" fill="#132b40" stroke="#e8f4ff" stroke-width=".022">
        <path d="${cockpit}"/><path transform="scale(1 -1)" d="${cockpit}"/>
      </g>
      <path fill="url(#sa-blue)" d="M${end-.14} 0Q${end+r} -${r*.29} ${length} -.09V.09Q${end+r} ${r*.29} ${end-.14} 0Z"/>
    </g>
    <rect fill="#0d1e2e" x="${start-.25}" width="${end-start+.5}" y="-${r*.88}" height="${r*1.76}" rx=".38"/>
    ${cabin(start,end,r,unit)}
  </svg>`;
}
