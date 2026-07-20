import { SimCore } from '@/simulation/core';
const core = new SimCore(undefined, { name: 'T', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
console.log(core.execute({ id:'1', type:'UNLOCK_PORT', targetId:'sin', issuedAt:0 }));
console.log(core.execute({ id:'2', type:'UNLOCK_PORT', targetId:'tyo', issuedAt:0 }));
const r = core.execute({ id:'3', type:'CREATE_ROUTE', params:{ portIds:['sha','tyo','sin'] }, issuedAt:0 });
console.log('create:', r);
const ship = core.state.ships[0];
console.log('route chain len:', core.state.routes[0]?.chain.length, 'portIds:', JSON.stringify(core.state.routes[0]?.portIds));
try {
  console.log(core.execute({ id:'4', type:'ASSIGN_SHIP_TO_ROUTE', targetId: ship.id, params:{ routeId:'C1' }, issuedAt:0 }));
} catch(e) { console.log('ERR:', (e as Error).message, (e as Error).stack?.split('\n').slice(0,4).join(' | ')); }
