import {db} from '../../../../../lib/db.js';
import {requireAdmin,sameOrigin} from '../../../../../lib/auth.js';
import {z} from 'zod';

export const dynamic='force-dynamic';
const connectorTypes=['M-M','F-M','F-F'];
const wireLengths=[10,20,30];
const rowSchema=z.object({
 connector_type:z.enum(['M-M','F-M','F-F']),
 wire_length_cm:z.union([z.literal(10),z.literal(20),z.literal(30)]),
 price_cents:z.number().int().min(0).max(100000000),
 version:z.number().int().min(1)
});
const schema=z.object({
 rows:z.array(rowSchema).length(9),
 reason:z.string().trim().min(1).max(300).default('Updated Dupont type-and-length prices')
});
const skuKey=(type,length)=>type+'|'+length;

async function synchronizePendingVariantPrices(client,connectorType,wireLengthCm,newPrice,actor){
 const {rows:orders}=await client.query(`SELECT id,reference,items,total_cents,promotion FROM orders
  WHERE status='Pending' AND qr_payment_opened_at IS NULL
   AND payment_reference IS NULL AND payment_verified_at IS NULL
   AND items @> $1::jsonb ORDER BY id FOR UPDATE`,
  [JSON.stringify([{id:'cb-076',connector_type:connectorType,wire_length_cm:wireLengthCm}])]);
 let changed=0;
 for(const order of orders){
  let modified=false;
  const items=order.items.map(item=>{
   if(item.id!=='cb-076'||item.connector_type!==connectorType||item.wire_length_cm!==wireLengthCm||
      item.review_status==='confirmed'||item.promotion_gift||item.price_cents===newPrice)return item;
   modified=true;return {...item,price_cents:newPrice};
  });
  if(!modified)continue;
  const subtotal=items.reduce((sum,item)=>sum+item.price_cents*item.quantity,0);
  let promotion=order.promotion,discount=0;
  if(promotion){
   if(promotion.kind==='percent'){
    const oldSubtotal=Number(promotion.subtotal_cents)||0;
    discount=oldSubtotal>0?Math.min(subtotal,Math.round(subtotal*Number(promotion.discount_cents)/oldSubtotal)):0;
   }else if(promotion.kind==='fixed')discount=Math.min(subtotal,Number(promotion.discount_cents)||0);
   promotion={...promotion,subtotal_cents:subtotal,discount_cents:discount};
  }
  const total=subtotal-discount;
  await client.query('UPDATE orders SET items=$2,total_cents=$3,promotion=$4,version=version+1,updated_at=now() WHERE id=$1',
   [order.id,JSON.stringify(items),total,promotion?JSON.stringify(promotion):null]);
  await client.query('INSERT INTO order_events(order_id,status,actor,note) VALUES($1,$2,$3,$4)',
   [order.id,'Pending',actor,'Dupont '+connectorType+' · '+wireLengthCm+' cm unit price updated; revised order total: PHP '+(total/100).toFixed(2)]);
  changed++;
 }
 return changed;
}

export async function POST(req){
 let admin;
 try{sameOrigin(req);admin=await requireAdmin();}
 catch{return Response.json({error:'Your admin session may have expired. Sign in again.'},{status:403,headers:{'Cache-Control':'no-store'}});}
 let parsed;
 try{parsed=schema.safeParse(await req.json());}
 catch{return Response.json({error:'The connector-and-length pricing form could not be read.'},{status:400});}
 if(!parsed.success)return Response.json({error:'Enter a valid unit price for all nine Dupont type-and-length combinations.'},{status:400});
 const {rows,reason}=parsed.data;
 const keys=rows.map(row=>skuKey(row.connector_type,row.wire_length_cm));
 const expected=connectorTypes.flatMap(type=>wireLengths.map(length=>skuKey(type,length)));
 if(new Set(keys).size!==9||expected.some(key=>!keys.includes(key))){
  return Response.json({error:'Each of the nine connector type and length combinations must appear exactly once.'},{status:400});
 }
 const client=await db().connect();let open=false;
 try{
  await client.query('BEGIN');open=true;
  const {rows:current}=await client.query(`SELECT * FROM product_variant_prices
   WHERE product_id='cb-076' ORDER BY connector_type,wire_length_cm FOR UPDATE`);
  if(current.length!==9)throw Object.assign(new Error('All nine Dupont prices are not initialized. Refresh inventory after the production migration.'),{status:409});
  const saved=[];let repricedOrders=0;
  for(const input of rows){
   const before=current.find(row=>row.connector_type===input.connector_type&&row.wire_length_cm===input.wire_length_cm);
   if(!before||before.version!==input.version)throw Object.assign(new Error('The '+input.connector_type+' · '+input.wire_length_cm+' cm price changed in another session. Refresh inventory and retry.'),{status:409});
   const {rows:[after]}=await client.query(`UPDATE product_variant_prices SET price_cents=$4,version=version+1,updated_at=now()
    WHERE product_id='cb-076' AND connector_type=$1 AND wire_length_cm=$2 AND version=$3 RETURNING *`,
    [input.connector_type,input.wire_length_cm,input.version,input.price_cents]);
   if(!after)throw Object.assign(new Error('The '+input.connector_type+' · '+input.wire_length_cm+' cm price changed while saving. Refresh and retry.'),{status:409});
   if(before.price_cents!==after.price_cents){
    await client.query(`INSERT INTO product_audit(product_id,actor,reason,before_data,after_data)
     VALUES('cb-076',$1,$2,$3,$4)`,[admin.email,reason+' · '+input.connector_type+' · '+input.wire_length_cm+' cm price',
      JSON.stringify({...before,record_type:'connector_length_price'}),JSON.stringify({...after,record_type:'connector_length_price'})]);
    repricedOrders+=await synchronizePendingVariantPrices(client,input.connector_type,input.wire_length_cm,after.price_cents,admin.email);
   }
   saved.push(after);
  }
  await client.query('COMMIT');open=false;
  return Response.json({variantPrices:saved,repriced_orders:repricedOrders},{headers:{'Cache-Control':'no-store'}});
 }catch(error){
  if(open)await client.query('ROLLBACK').catch(()=>{});
  if(error.status===409)return Response.json({error:error.message},{status:409,headers:{'Cache-Control':'no-store'}});
  console.error('Dupont type-and-length pricing save failed:',error.code||error.name);
  return Response.json({error:'Dupont type-and-length prices could not be saved. Please retry.'},{status:503,headers:{'Cache-Control':'no-store'}});
 }finally{client.release();}
}
