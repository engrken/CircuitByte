import {db} from '../../../../../lib/db.js';
import {requireAdmin,sameOrigin} from '../../../../../lib/auth.js';
import {z} from 'zod';

export const dynamic='force-dynamic';
const rowSchema=z.object({
 connector_type:z.enum(['M-M','F-M','F-F']),
 price_cents:z.number().int().min(0).max(100000000),
 version:z.number().int().min(1)
});
const schema=z.object({
 rows:z.array(rowSchema).length(3),
 reason:z.string().trim().min(1).max(300).default('Updated Dupont connector-type prices')
});

async function synchronizePendingVariantPrices(client,connectorType,newPrice,actor){
 const {rows:orders}=await client.query(`SELECT id,reference,items,total_cents,promotion FROM orders
  WHERE status='Pending' AND qr_payment_opened_at IS NULL
   AND payment_reference IS NULL AND payment_verified_at IS NULL
   AND items @> $1::jsonb ORDER BY id FOR UPDATE`,[JSON.stringify([{id:'cb-076',connector_type:connectorType}])]);
 let changed=0;
 for(const order of orders){
  let modified=false;
  const items=order.items.map(item=>{
   if(item.id!=='cb-076'||item.connector_type!==connectorType||item.review_status==='confirmed'||item.promotion_gift||item.price_cents===newPrice)return item;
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
   [order.id,'Pending',actor,'Dupont '+connectorType+' unit price updated; revised order total: PHP '+(total/100).toFixed(2)]);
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
 catch{return Response.json({error:'The connector pricing form could not be read.'},{status:400});}
 if(!parsed.success)return Response.json({error:'Enter a valid unit price for all three connector types.'},{status:400});
 const {rows,reason}=parsed.data;
 if(new Set(rows.map(row=>row.connector_type)).size!==3)return Response.json({error:'Each connector type must appear exactly once.'},{status:400});
 const client=await db().connect();let open=false;
 try{
  await client.query('BEGIN');open=true;
  const {rows:current}=await client.query(`SELECT * FROM product_variant_prices
   WHERE product_id='cb-076' ORDER BY connector_type FOR UPDATE`);
  if(current.length!==3)throw Object.assign(new Error('Dupont connector prices are not initialized. Refresh inventory after the production migration.'),{status:409});
  const saved=[];let repricedOrders=0;
  for(const input of rows){
   const before=current.find(row=>row.connector_type===input.connector_type);
   if(!before||before.version!==input.version)throw Object.assign(new Error('The '+input.connector_type+' price changed in another session. Refresh inventory and retry.'),{status:409});
   const {rows:[after]}=await client.query(`UPDATE product_variant_prices SET price_cents=$3,version=version+1,updated_at=now()
    WHERE product_id='cb-076' AND connector_type=$1 AND version=$2 RETURNING *`,
    [input.connector_type,input.version,input.price_cents]);
   if(!after)throw Object.assign(new Error('The '+input.connector_type+' price changed while saving. Refresh and retry.'),{status:409});
   if(before.price_cents!==after.price_cents){
    await client.query(`INSERT INTO product_audit(product_id,actor,reason,before_data,after_data)
     VALUES('cb-076',$1,$2,$3,$4)`,[admin.email,reason+' · '+input.connector_type+' price',
      JSON.stringify({...before,record_type:'connector_price'}),JSON.stringify({...after,record_type:'connector_price'})]);
    repricedOrders+=await synchronizePendingVariantPrices(client,input.connector_type,after.price_cents,admin.email);
   }
   saved.push(after);
  }
  await client.query('COMMIT');open=false;
  return Response.json({variantPrices:saved,repriced_orders:repricedOrders},{headers:{'Cache-Control':'no-store'}});
 }catch(error){
  if(open)await client.query('ROLLBACK').catch(()=>{});
  if(error.status===409)return Response.json({error:error.message},{status:409,headers:{'Cache-Control':'no-store'}});
  console.error('Dupont connector pricing save failed:',error.code||error.name);
  return Response.json({error:'Dupont connector prices could not be saved. Please retry.'},{status:503,headers:{'Cache-Control':'no-store'}});
 }finally{client.release();}
}
