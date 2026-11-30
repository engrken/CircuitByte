import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOrder,snapshotItems,stockChange,transitions} from '../lib/order-rules.mjs';
const product={id:'one',name:'Board',price_cents:10000,stock:10,reserved_stock:3,active:true};
const order={name:'Test customer',contact:'09171234567',location:'Barangay landmark, Roxas City',city:'Roxas City, Capiz',notes:'',requestId:'e16ea8ad-8e34-4b4d-b88a-392f41101a6e',token:'a'.repeat(64),items:[{id:'one',quantity:2,price_cents:10000}]};
test('valid Roxas City guest checkout',()=>assert.equal(validateOrder(order).location,order.location));
test('rejects another city, duplicate items, fractional quantity and missing meetup',()=>{for(const p of [{city:'Iloilo'},{items:[...order.items,...order.items]},{items:[{...order.items[0],quantity:1.5}]},{location:''}])assert.throws(()=>validateOrder({...order,...p}));});
test('server snapshots prices and rejects price changes, unavailable products and reserved stock',()=>{assert.deepEqual(snapshotItems(order.items,[product]),[{id:'one',name:'Board',quantity:2,price_cents:10000}]);for(const p of [{price_cents:10001},{active:false},{stock:4}])assert.throws(()=>snapshotItems(order.items,[{...product,...p}]));});
test('unknown stock may be requested but cannot be confirmed',()=>{assert.equal(snapshotItems(order.items,[{...product,stock:null,reserved_stock:0}]).length,1);assert.throws(()=>stockChange('Pending','Confirmed',{...product,stock:null,reserved_stock:0},2));});
test('confirm reserves, ready keeps stock, complete deducts both',()=>{let p={...product,...stockChange('Pending','Confirmed',product,2)};assert.equal(p.stock,10);assert.equal(p.reserved_stock,5);p={...p,...stockChange('Confirmed','Ready',p,2)};assert.equal(p.reserved_stock,5);assert.deepEqual(stockChange('Ready','Completed',p,2),{stock:8,reserved_stock:3});});
test('cancellation releases reservations only for confirmed or ready orders',()=>{assert.deepEqual(stockChange('Pending','Cancelled',product,2),{stock:10,reserved_stock:3});for(const state of ['Confirmed','Ready'])assert.deepEqual(stockChange(state,'Cancelled',product,2),{stock:10,reserved_stock:1});});
test('rejects overselling, double completion, terminal changes and skipped transitions',()=>{assert.throws(()=>stockChange('Pending','Confirmed',product,8));for(const from of Object.keys(transitions))for(const to of Object.keys(transitions))if(!transitions[from].includes(to))assert.throws(()=>stockChange(from,to,product,2));});

test('rejects negative, noninteger and excessive cart quantities',()=>{
 for(const quantity of [-1,0,0.5,1000])assert.throws(()=>validateOrder({...order,items:[{...order.items[0],quantity}]}));
});
test('prevents overselling when reservations consume remaining stock',()=>{
 assert.throws(()=>stockChange('Pending','Confirmed',{...product,stock:5,reserved_stock:4},2));
 assert.throws(()=>stockChange('Ready','Completed',{...product,stock:1,reserved_stock:2},2));
});
test('completed and cancelled orders cannot transition again',()=>{
 assert.deepEqual(transitions.Completed,[]);
 assert.deepEqual(transitions.Cancelled,[]);
});

test('Dupont inventory is independent by connector type and exact supported length',()=>{
 const wire={...product,id:'cb-076',name:'Dupont Jump Wire',price_cents:700,stock:null,reserved_stock:0};
 const first={id:wire.id,quantity:2,price_cents:700,option:'F-M',wireLengthCm:10};
 const second={id:wire.id,quantity:2,price_cents:900,option:'M-M',wireLengthCm:20};
 const third={id:wire.id,quantity:1,price_cents:600,option:'F-M',wireLengthCm:20};
 const prices=[
  {product_id:wire.id,connector_type:'F-M',wire_length_cm:10,price_cents:700},
  {product_id:wire.id,connector_type:'F-M',wire_length_cm:20,price_cents:600},
  {product_id:wire.id,connector_type:'M-M',wire_length_cm:20,price_cents:900},
  {product_id:wire.id,connector_type:'F-F',wire_length_cm:10,price_cents:500}
 ];
 const bins=[
  {product_id:wire.id,connector_type:'F-M',wire_length_cm:10,stock:4,reserved_stock:1},
  {product_id:wire.id,connector_type:'M-M',wire_length_cm:20,stock:5,reserved_stock:0},
  {product_id:wire.id,connector_type:'F-M',wire_length_cm:20,stock:6,reserved_stock:0}
 ];
 assert.throws(()=>validateOrder({...order,items:[{...first,wireLengthCm:undefined}]}),/10, 20 or 30 cm/);
 assert.throws(()=>validateOrder({...order,items:[{...first,option:'X-X'}]}),/connector type/);
 assert.throws(()=>validateOrder({...order,items:[{...first,wireLengthCm:30.5}]}),/10, 20 or 30 cm/);
 assert.throws(()=>validateOrder({...order,items:[first,first]}),/Combine quantities/);
 assert.throws(()=>validateOrder({...order,items:[{...order.items[0],wireLengthCm:10}]}),/does not accept a wire length/);
 const normalized=validateOrder({...order,items:[{...first,option:'M-F'}]}).items[0];
 assert.equal(normalized.option,'F-M');
 const validated=validateOrder({...order,items:[first,second,third]}).items;
 const snapshots=snapshotItems(validated,[wire],bins,prices);
 assert.deepEqual(snapshots.map(item=>item.option),['F-M · 10 cm','F-M · 20 cm','M-M · 20 cm']);
 assert.deepEqual(snapshots.map(item=>[item.connector_type,item.wire_length_cm,item.price_cents]),[['F-M',10,700],['F-M',20,600],['M-M',20,900]]);
 assert.throws(()=>snapshotItems([first],[wire],bins,[{...prices[0],price_cents:701}]),/price changed/);
  assert.throws(()=>snapshotItems([first],[wire],[bins[0]],[prices[1]]),/no configured price/);
 assert.throws(()=>snapshotItems(validated,[wire],[{...bins[0],stock:2},...bins.slice(1)],prices),/Insufficient available stock/);
 assert.throws(()=>snapshotItems(validated,[wire],bins.slice(0,1),prices),/not configured in inventory/);
 assert.throws(()=>snapshotItems([first],[wire],[{...bins[0],stock:null,reserved_stock:0}],prices),/Stock has not been counted/);
});
