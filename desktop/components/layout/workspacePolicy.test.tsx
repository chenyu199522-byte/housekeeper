import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { collapseDistance, sizeWorkspace, workspacePolicy } from './workspacePolicy';
import WorkspaceHeading from './WorkspaceHeading';

afterEach(cleanup);

it('uses logical pixels and the narrower of screen and reading pane',()=>{
  expect(workspacePolicy(1920,1420,1080)).toEqual({band:'wide',columns:3,short:false});
  expect(workspacePolicy(1920,1419,1080).columns).toBe(2);
  expect(workspacePolicy(1440,1320,900)).toMatchObject({band:'desktop',columns:2});
  expect(workspacePolicy(1439,1200,800)).toMatchObject({band:'medium',columns:2});
  expect(workspacePolicy(1024,849,600)).toEqual({band:'medium',columns:1,short:true});
  expect(workspacePolicy(1023,1023,601)).toEqual({band:'narrow',columns:1,short:false});
  expect([280,600,1400].map(collapseDistance)).toEqual([64,96,128]);
});

it('switches back to full width without persisting a density or replacing custom layout',()=>{
  const el=document.createElement('section');
  el.dataset.density='custom';
  el.dataset.veCustomMain='true';
  sizeWorkspace(el,2048,1250,1820);
  const original=el.outerHTML;
  sizeWorkspace(el,721,480,701);
  expect(el.dataset.workspaceColumns).toBe('1');
  expect(el.hasAttribute('data-workspace-short')).toBe(true);
  sizeWorkspace(el,2048,1250,1820);
  expect(el.outerHTML).toBe(original);
});

function open(){
  render(<><WorkspaceHeading page="work" label="工作收入" english={false}>Housekeeper</WorkspaceHeading>
    <main id="hk-main-content" tabIndex={-1}><div className="ve-host" data-section-label="时间成本"/></main></>);
  return screen.getByRole('main');
}
it('shows the active section after scroll and returns keyboard focus to main',async()=>{
  const main=open();
  fireEvent.scroll(main,{target:{scrollTop:200}});
  const back=await screen.findByRole('button',{name:'时间成本 · 返回顶部'});
  back.focus();
  fireEvent.click(back);
  expect(main.scrollTop).toBe(0);
  expect(document.activeElement).toBe(main);
  fireEvent.scroll(main);
  await waitFor(()=>expect(screen.queryByRole('button')).toBeNull());
});
it('avoids a second title for wallet and layout studio',async()=>{
  const main=open(),host=main.firstElementChild!;
  fireEvent.scroll(main,{target:{scrollTop:200}});
  await screen.findByRole('button');
  for(const attr of ['wallet','studio']){
    if(attr==='wallet')host.classList.add('wallet-detail');
    else host.setAttribute('data-studio-editing','');
    fireEvent(main,new Event('hk-section-change'));
    await waitFor(()=>expect(screen.queryByRole('button')).toBeNull());
    host.classList.remove('wallet-detail');
    host.removeAttribute('data-studio-editing');
    fireEvent(main,new Event('hk-section-change'));
    await screen.findByRole('button');
  }
});