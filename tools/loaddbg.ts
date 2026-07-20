import { Player } from './player';
const p = new Player({ name: '装载调试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] });
const ship = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
// 船在上海装货（指派即触发 handleCargo）
console.log('指派后 manifest:', JSON.stringify(ship.manifest, null, 1));
console.log('sha portCalls:', ship.portCalls);
import { PORT_ECONOMY } from '../src/data/goods';
console.log('sha produces:', PORT_ECONOMY.sha.produces);
console.log('tyo consumes:', PORT_ECONOMY.tyo.consumes);
