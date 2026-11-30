import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();
// PGlite runs one session; real PostgreSQL supplies advisory locks in production.
const query=(sql,args)=>sql.startsWith('SELECT pg_advisory_xact_lock')?Promise.resolve({rows:[]}):pg.query(sql,args);
const connection={query,release(){}};
mock.module('../lib/db.js',{namedExports:{db:()=>({query,connect:async()=>connection})}});
const {createOrder,createManualOrder,updateOrder,reviewOrderItem,trackOrder,listCustomerOrders,recordPaymentReference,cancelCustomerOrder}=await import('../lib/orders.js');
let adminSignedIn=false;
mock.module('../lib/auth.js',{namedExports:{requireAdmin:async()=>{
 if(!adminSignedIn)throw new Error('Unauthorized');
 return {email:'admin@example.invalid'};
},sameOrigin:()=>{}}});
const {GET:adminOrders,DELETE:deleteOrder,PATCH:restoreOrder}=await import('../app/api/admin/orders/route.js');
const {POST:saveVariantPrices}=await import('../app/api/admin/products/variant-prices/route.js');
const schema=await readFile(new URL('../scripts/schema.sql',import.meta.url),'utf8');
async function reviewAllItems(id){
 const {rows:[order]}=await query('SELECT version,items FROM orders WHERE id=$1',[id]);
 let version=order.version;
 for(let index=0;index<order.items.length;index++){
  await reviewOrderItem({id,version,index,action:'confirm',reason:''},'QA admin');
  version++;
 }
 return version;
}
after(()=>pg.close());
test('SQL migration and order lifecycle against isolated PostgreSQL engine',async()=>{
 await pg.exec(schema);await pg.exec(schema);
 await query("INSERT INTO products(id,name,categories,price_cents,stock) VALUES('board','Board',ARRAY['boards'],15000,5),('sensor','Sensor',ARRAY['sensors'],1000,1),('unknown','Uncounted',ARRAY['tools'],100,NULL)");
 const body={name:'QA customer',contact:'09171234567',location:'Roxas City test landmark',city:'Roxas City, Capiz',notes:'',requestId:crypto.randomUUID(),token:'b'.repeat(64),items:[{id:'board',quantity:3,price_cents:15000}]};
 const user={id:'qa-member',email:'buyer@example.invalid'};
 const first=await createOrder(body,'test',user);assert.equal(first.total_cents,45000);assert.equal(first.status,'Pending');
 assert.equal((await createOrder(body,'test',user)).reference,first.reference);assert.equal((await query('SELECT count(*) FROM orders')).rows[0].count,1);
 await assert.rejects(createOrder({...body,name:'Different'},'test',user),/different details/);
 assert.equal((await trackOrder(body.token)).reference,first.reference);await assert.rejects(trackOrder('c'.repeat(64)),/not found/);
 assert.equal('contact' in await trackOrder(body.token),false);
 const reviewedVersion=await reviewAllItems(body.requestId);
 const update={id:body.requestId,version:reviewedVersion,status:'Confirmed',confirmed_location:'Agreed Roxas City test landmark',customer_update:'Tomorrow, 2 PM PHT'};
 await updateOrder(update,'QA admin');let product=(await query("SELECT * FROM products WHERE id='board'")).rows[0];assert.equal(product.stock,5);assert.equal(product.reserved_stock,3);
 await assert.rejects(updateOrder(update,'QA admin'),/changed/);
 const second={...body,requestId:crypto.randomUUID(),token:'d'.repeat(64)};await assert.rejects(createOrder(second,'test',user),/Insufficient/);
 await updateOrder({...update,version:reviewedVersion+1,status:'Ready'},'QA admin');await updateOrder({...update,version:reviewedVersion+2,status:'Completed'},'QA admin');
 product=(await query("SELECT * FROM products WHERE id='board'")).rows[0];assert.equal(product.stock,2);assert.equal(product.reserved_stock,0);
 const invoice=(await query('SELECT customer_email,subtotal_cents FROM order_invoices WHERE order_id=$1',[body.requestId])).rows[0];
 assert.equal(invoice.customer_email,user.email);assert.equal(invoice.subtotal_cents,45000);
 await assert.rejects(updateOrder({...update,version:reviewedVersion+3,status:'Completed'},'QA admin'),/closed/);
 const third={...body,requestId:crypto.randomUUID(),token:'e'.repeat(64),items:[{id:'board',quantity:2,price_cents:15000}]};await createOrder(third,'test',user);const thirdVersion=await reviewAllItems(third.requestId);await updateOrder({...update,id:third.requestId,version:thirdVersion},'QA admin');await updateOrder({...update,id:third.requestId,version:thirdVersion+1,status:'Cancelled'},'QA admin');
 product=(await query("SELECT * FROM products WHERE id='board'")).rows[0];assert.equal(product.stock,2);assert.equal(product.reserved_stock,0);
 // A multi-item confirmation failure rolls back reservations of every item.
 const fourth={...body,requestId:crypto.randomUUID(),token:'f'.repeat(64),items:[{id:'board',quantity:2,price_cents:15000},{id:'unknown',quantity:1,price_cents:100}]};await createOrder(fourth,'test',user);const fourthVersion=await reviewAllItems(fourth.requestId);await assert.rejects(updateOrder({...update,id:fourth.requestId,version:fourthVersion},'QA admin'),/Count and verify/);
 assert.equal((await query("SELECT reserved_stock FROM products WHERE id='board'")).rows[0].reserved_stock,0);
 assert.equal((await query('SELECT status FROM orders WHERE id=$1',[fourth.requestId])).rows[0].status,'Pending');
 await assert.rejects(query("UPDATE products SET reserved_stock=3 WHERE id='board'"),/products_reservation_check/);
 assert.equal((await query('SELECT count(*) FROM product_audit')).rows[0].count,4);
});

test('Maxim checkout records fee acknowledgment and limits delivery data to the buyer and selected admin order',async()=>{
 await pg.exec(schema);
 await query("INSERT INTO products(id,name,categories,price_cents,stock) VALUES('delivery-fixture','Delivery item',ARRAY['boards'],5500,1)");
 const origin='https://circuitbyte.vercel.app',address='Unit 12, Test Street, Roxas City';
 const buyer={id:'maxim-buyer',email:'maxim-buyer@example.invalid'};
 const body={name:'Delivery Customer',contact:'09170000000',location:address,city:'Roxas City, Capiz',
  notes:'Private delivery instructions',requestId:crypto.randomUUID(),token:'2'.repeat(64),items:[{id:'delivery-fixture',quantity:1,price_cents:5500}],
  fulfillmentMethod:'maxim',invoice:{tin:'test-invoice-identifier'}};
 await assert.rejects(createOrder(body,'test',buyer),/Acknowledge/);
 const accepted={...body,deliveryFeeAccepted:true};
 const receipt=await createOrder(accepted,'test',buyer);
 assert.equal(receipt.fulfillment_method,'maxim');
 assert.equal(receipt.total_cents,5500);
 assert.equal('proposed_location' in receipt,false);
 assert.equal((await createOrder(accepted,'test',buyer)).reference,receipt.reference);
 await assert.rejects(createOrder({...accepted,fulfillmentMethod:'meetup'},'test',buyer),/different details/);
 const tracked=await trackOrder(body.token);
 assert.deepEqual(Object.keys(tracked).sort(),['reference','status','updated_at']);
 assert.equal(tracked.reference,receipt.reference);
 const [owned]=await listCustomerOrders(buyer.id);
 assert.equal(owned.proposed_location,address);
 assert.equal('invoice_tin' in owned,false);
 assert.deepEqual(await listCustomerOrders('other-buyer'),[]);

 const detailRequest=new Request(origin+'/api/admin/orders?id='+body.requestId);
 assert.equal((await adminOrders(detailRequest)).status,401);
 adminSignedIn=true;
 const response=await adminOrders(new Request(origin+'/api/admin/orders',{
  headers:{'x-circuitbyte-order-search':new URLSearchParams({q:buyer.email}).toString()}
 }));
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 const data=await response.json();
 assert.equal(data.orders.length,1);
 const listed=data.orders[0];
 assert.equal(listed.item_count,1);
 for(const key of ['customer_name','customer_email','contact','notes','proposed_location','invoice_tin','payment_reference'])assert.equal(key in listed,false);

 const {order}=await (await adminOrders(detailRequest)).json();
 assert.equal(order.proposed_location,address);
 assert.equal(order.customer_email,buyer.email);
 assert.ok(order.delivery_fee_acknowledged_at);
 const reviewedVersion=await reviewAllItems(body.requestId);
 const update={id:body.requestId,version:reviewedVersion,status:'Confirmed',confirmed_location:'',customer_update:''};
 await assert.rejects(updateOrder(update,'QA admin'),/Confirm the delivery address/);
 const confirmed=await updateOrder({...update,confirmed_location:address},'QA admin');
 assert.equal(confirmed.order.status,'Confirmed');
 assert.equal((await listCustomerOrders(buyer.id))[0].confirmed_location,address);
});

test('admins can delete and restore cancelled orders while retaining the payment and stock history',async()=>{
 await pg.exec(schema);
 await query("INSERT INTO products(id,name,categories,price_cents,stock) VALUES('cancel-fixture','Cancel item',ARRAY['boards'],5000,1)");
 const origin='https://circuitbyte.vercel.app';
 const buyer={id:'cancel-buyer',email:'cancel-buyer@example.invalid'};
 const id=crypto.randomUUID(),token='9'.repeat(64);
 const receipt=await createOrder({name:'Cancel Buyer',contact:'09170000001',location:'Test landmark, Roxas City',city:'Roxas City, Capiz',
  notes:'',requestId:id,token,items:[{id:'cancel-fixture',quantity:1,price_cents:5000}],paymentMethod:'qrph'},'test',buyer);
 const action=(method,version)=>new Request(origin+'/api/admin/orders',{
  method,headers:{'Content-Type':'application/json'},body:JSON.stringify({id,version})
 });
 const list=async status=>{
  const params=new URLSearchParams({status,q:receipt.reference});
  const response=await adminOrders(new Request(origin+'/api/admin/orders?'+params));
  assert.equal(response.status,200);
  return response.json();
 };
 const reviewedVersion=await reviewAllItems(id);
 adminSignedIn=false;
 assert.equal((await deleteOrder(action('DELETE',reviewedVersion))).status,403);
 adminSignedIn=true;
 assert.equal((await deleteOrder(action('DELETE',1))).status,409);
 const update={id,version:reviewedVersion,status:'Pending',confirmed_location:'Test landmark, Roxas City',customer_update:''};
 await updateOrder({...update,openQrPayment:true},'QA admin');
 await recordPaymentReference(id,'ABC123456',buyer.id);
 await updateOrder({...update,version:reviewedVersion+1+1,verifyPayment:true},'QA admin');
 await updateOrder({...update,version:reviewedVersion+3,status:'Cancelled'},'QA admin');
 const stock=()=>query("SELECT stock,reserved_stock FROM products WHERE id='cancel-fixture'").then(result=>result.rows[0]);
 assert.deepEqual(await stock(),{stock:1,reserved_stock:0});
 const cancelled=await list('Cancelled');
 assert.equal(cancelled.orders.length,1);
 assert.equal((await deleteOrder(action('DELETE',reviewedVersion+2))).status,409);
 const deletion=await deleteOrder(action('DELETE',reviewedVersion+4));
 assert.equal(deletion.status,200);
 assert.ok((await deletion.json()).order.deleted_at);
 assert.equal((await list('Cancelled')).orders.length,0);
 assert.equal((await list('')).orders.length,0);
 const deleted=await list('Deleted');
 assert.equal(deleted.orders[0].id,id);
 assert.equal(deleted.summary.cancelled,cancelled.summary.cancelled-1);
 assert.equal(deleted.summary.deleted,cancelled.summary.deleted+1);
 assert.equal((await trackOrder(token)).status,'Cancelled');
 const [buyerOrder]=await listCustomerOrders(buyer.id);
 assert.equal(buyerOrder.payment_reference,'ABC123456');
 assert.ok(buyerOrder.payment_verified_at);
 assert.deepEqual(await stock(),{stock:1,reserved_stock:0});
 assert.equal((await restoreOrder(action('PATCH',reviewedVersion+5))).status,200);
 assert.equal((await list('Deleted')).orders.length,0);
 assert.equal((await list('Cancelled')).orders.length,1);
 const audit=(await query("SELECT note FROM order_events WHERE order_id=$1 AND actor='admin@example.invalid' ORDER BY id",[id])).rows;
 assert.deepEqual(audit.map(event=>event.note),['Deleted from admin orders','Restored to admin orders']);
});

test('buyer cancellation is ownership-scoped, pending-only, and releases a QR stock hold',async()=>{
 await pg.exec(schema);
 await query("INSERT INTO products(id,name,categories,price_cents,stock) VALUES('buyer-cancel-fixture','Buyer cancellation',ARRAY['boards'],2200,3)");
 const buyer={id:'buyer-cancel-owner',email:'buyer-cancel@example.invalid'};
 const create=async(token)=>{const id=crypto.randomUUID();await createOrder({name:'Buyer Cancellation',contact:'09171112222',location:'Roxas City test landmark',city:'Roxas City, Capiz',notes:'',requestId:id,token,items:[{id:'buyer-cancel-fixture',quantity:1,price_cents:2200}],paymentMethod:'qrph'},'test',buyer);return id;};
 const first=await create('a'.repeat(64));
 await assert.rejects(cancelCustomerOrder(first,'other-user'),/not found/);
 const cancelled=await cancelCustomerOrder(first,buyer.id,'Changed my mind');
 assert.equal(cancelled.status,'Cancelled');
 assert.equal((await query('SELECT status FROM orders WHERE id=$1',[first])).rows[0].status,'Cancelled');
 await assert.rejects(cancelCustomerOrder(first,buyer.id),/pending/);
 const second=await create('8'.repeat(64));
 const secondVersion=await reviewAllItems(second);
 await updateOrder({id:second,version:secondVersion,status:'Pending',confirmed_location:'Roxas City test landmark',customer_update:'',openQrPayment:true},'QA admin');
 assert.equal((await query("SELECT reserved_stock FROM products WHERE id='buyer-cancel-fixture'")).rows[0].reserved_stock,1);
 await cancelCustomerOrder(second,buyer.id,'No longer needed');
 assert.equal((await query("SELECT reserved_stock FROM products WHERE id='buyer-cancel-fixture'")).rows[0].reserved_stock,0);
 const third=await create('c'.repeat(64));
 const thirdVersion=await reviewAllItems(third);
 await updateOrder({id:third,version:thirdVersion,status:'Pending',confirmed_location:'Roxas City test landmark',customer_update:'',openQrPayment:true},'QA admin');
 await recordPaymentReference(third,'TRANSFER999',buyer.id);
 await assert.rejects(cancelCustomerOrder(third,buyer.id),/payment/);
 assert.equal((await query('SELECT status FROM orders WHERE id=$1',[third])).rows[0].status,'Pending');
});


test('manual offline orders reserve and deduct the exact Dupont connector-size bin',async()=>{
 await pg.exec(schema);
 await query("INSERT INTO products(id,name,categories,price_cents,stock) VALUES('cb-076','Dupont Jump Wire (M-M|F-M|F-F)',ARRAY['tools'],700,NULL)");
 const values=[];
 for(const type of ['M-M','F-M','F-F'])for(const length of [10,20,30])values.push([type,length,type==='F-F'&&length===30?null:type==='F-M'&&length===10?3:5]);
 for(const [type,length,stock] of values){
  await query('INSERT INTO product_variant_inventory(product_id,connector_type,wire_length_cm,stock) VALUES($1,$2,$3,$4)',['cb-076',type,length,stock]);
 }
 await query(`INSERT INTO product_variant_prices(product_id,connector_type,wire_length_cm,price_cents) VALUES
  ('cb-076','M-M',10,900),('cb-076','M-M',20,950),('cb-076','M-M',30,1000),
  ('cb-076','F-M',10,800),('cb-076','F-M',20,700),('cb-076','F-M',30,600),
  ('cb-076','F-F',10,500),('cb-076','F-F',20,450),('cb-076','F-F',30,400)`);
 await assert.rejects(createManualOrder({
  customerName:'Uncounted Stock Buyer',contact:'09170004444',location:'CircuitByte pickup counter, Roxas City',
  fulfillmentMethod:'meetup',paymentMethod:'cash',status:'Pending',
  items:[{id:'cb-076',quantity:1,option:'F-F',wireLengthCm:30}]
 },'QA admin'),/Stock has not been counted/);
 const manual=await createManualOrder({
  customerName:'Walk-in Buyer',contact:'09170001111',email:'walkin@example.invalid',
  location:'CircuitByte pickup counter, Roxas City',notes:'Offline sale',
  fulfillmentMethod:'meetup',paymentMethod:'cash',status:'Confirmed',
  items:[{id:'cb-076',quantity:2,option:'F-M',wireLengthCm:10,price_cents:1}]
 },'QA admin');
 assert.equal(manual.source,'manual');assert.equal(manual.status,'Confirmed');assert.equal(manual.total_cents,1600);
 let bin=(await query("SELECT stock,reserved_stock FROM product_variant_inventory WHERE product_id='cb-076' AND connector_type='F-M' AND wire_length_cm=10")).rows[0];
 assert.deepEqual(bin,{stock:3,reserved_stock:2});
 let other=(await query("SELECT stock,reserved_stock FROM product_variant_inventory WHERE product_id='cb-076' AND connector_type='M-M' AND wire_length_cm=10")).rows[0];
 assert.deepEqual(other,{stock:5,reserved_stock:0});
 const version=(await query('SELECT version FROM orders WHERE id=$1',[manual.id])).rows[0].version;
 await updateOrder({id:manual.id,version,status:'Cancelled',confirmed_location:'CircuitByte pickup counter',customer_update:''},'QA admin');
 bin=(await query("SELECT stock,reserved_stock FROM product_variant_inventory WHERE product_id='cb-076' AND connector_type='F-M' AND wire_length_cm=10")).rows[0];
 assert.deepEqual(bin,{stock:3,reserved_stock:0});
 const completed=await createManualOrder({
  customerName:'Offline QR Buyer',contact:'09170002222',email:'',
  location:'CircuitByte pickup counter, Roxas City',notes:'',
  fulfillmentMethod:'meetup',paymentMethod:'qrph',paymentReference:'QR-123456',paymentVerified:true,status:'Completed',
  items:[{id:'cb-076',quantity:2,option:'M-M',wireLengthCm:20}]
 },'QA admin');
 assert.equal(completed.status,'Completed');assert.equal(completed.total_cents,1900);
 const sale=(await query("SELECT stock,reserved_stock FROM product_variant_inventory WHERE product_id='cb-076' AND connector_type='M-M' AND wire_length_cm=20")).rows[0];
 assert.deepEqual(sale,{stock:3,reserved_stock:0});
 const saved=(await query('SELECT source,payment_verified_at,payment_reference FROM orders WHERE id=$1',[completed.id])).rows[0];
 assert.equal(saved.source,'manual');assert.ok(saved.payment_verified_at);assert.equal(saved.payment_reference,'QR123456');
 await assert.rejects(createManualOrder({
  customerName:'Oversell Buyer',contact:'09170003333',location:'CircuitByte pickup counter, Roxas City',
  fulfillmentMethod:'meetup',paymentMethod:'cash',status:'Pending',
  items:[{id:'cb-076',quantity:4,option:'M-M',wireLengthCm:20}]
 },'QA admin'),/Insufficient available stock/);
});

test('admin connector price edits update only the exact length on eligible unreviewed Pending lines',async()=>{
 const user={id:'price-qa',email:'pricebuyer@example.invalid'};
 const requestId=crypto.randomUUID();
 const body={name:'Price QA Buyer',contact:'09171234567',location:'CircuitByte pickup counter, Roxas City',
  city:'Roxas City, Capiz',notes:'',requestId,token:requestId.replaceAll('-','')+crypto.randomUUID().replaceAll('-',''),
  items:[{id:'cb-076',quantity:2,option:'F-F',wireLengthCm:10,price_cents:500}]};
 const order=await createOrder(body,'price-qa',user);assert.equal(order.total_cents,1000);
 const otherRequestId=crypto.randomUUID();
 const otherBody={...body,requestId:otherRequestId,token:otherRequestId.replaceAll('-','')+crypto.randomUUID().replaceAll('-',''),
  items:[{id:'cb-076',quantity:2,option:'F-F',wireLengthCm:20,price_cents:450}]};
 const otherOrder=await createOrder(otherBody,'price-qa',user);assert.equal(otherOrder.total_cents,900);
 const otherBeforeVersion=(await query('SELECT version FROM orders WHERE id=$1',[otherRequestId])).rows[0].version;
 const beforeVersion=(await query('SELECT version FROM orders WHERE id=$1',[requestId])).rows[0].version;
 adminSignedIn=true;
 const {rows:prices}=await query("SELECT connector_type,wire_length_cm,price_cents,version FROM product_variant_prices WHERE product_id='cb-076' ORDER BY connector_type,wire_length_cm");
 const rows=prices.map(row=>({connector_type:row.connector_type,wire_length_cm:row.wire_length_cm,
  price_cents:row.connector_type==='F-F'&&row.wire_length_cm===10?550:row.price_cents,version:row.version}));
 const response=await saveVariantPrices(new Request('https://circuitbyte.vercel.app/api/admin/products/variant-prices',{
  method:'POST',headers:{Origin:'https://circuitbyte.vercel.app','Content-Type':'application/json'},
  body:JSON.stringify({rows,reason:'Price QA test'})
 }));
 assert.equal(response.status,200,await response.clone().text());
 const result=await response.json();assert.equal(result.repriced_orders,1);
 const saved=(await query('SELECT items,total_cents,version FROM orders WHERE id=$1',[requestId])).rows[0];
 assert.equal(saved.total_cents,1100);assert.equal(saved.items[0].price_cents,550);assert.equal(saved.version,beforeVersion+1);
 const untouched=(await query('SELECT items,total_cents,version FROM orders WHERE id=$1',[otherRequestId])).rows[0];
 assert.equal(untouched.total_cents,900);assert.equal(untouched.items[0].price_cents,450);assert.equal(untouched.version,otherBeforeVersion);
});
