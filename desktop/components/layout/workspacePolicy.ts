// These are CSS pixels. Windows already accounts for display scaling. Panels can
// request fewer columns; a narrow reader must never inherit the monitor width.
export function workspacePolicy(windowWidth:number,available:number,height:number) {
  const band=windowWidth>=1920?'wide':windowWidth>=1440?'desktop':windowWidth>=1024?'medium':'narrow';
  const columns=band==='wide'&&available>=1420?3:band!=='narrow'&&available>=850?2:1;
  return {band,columns,short:height<=600};
}

export function sizeWorkspace(el:HTMLElement,viewportWidth:number,viewportHeight:number,available:number){
  const {band,columns,short}=workspacePolicy(viewportWidth,available,viewportHeight);
  const data=el.dataset;
  if(data.workspace!==band)data.workspace=band;
  if(data.workspaceColumns!==String(columns))data.workspaceColumns=String(columns);
  if(short!==el.hasAttribute('data-workspace-short'))el.toggleAttribute('data-workspace-short',short);
}

export function collapseDistance(visibleHeight:number){
  return Math.min(128,Math.max(64,Math.round(visibleHeight*.16)));
}
