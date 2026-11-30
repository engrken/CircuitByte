import {db} from '../../../../../lib/db.js';
import {requireAdmin,sameOrigin} from '../../../../../lib/auth.js';
import {z} from 'zod';

export const dynamic='force-dynamic';
const rowSchema=z.object({
 connector_type:z.enum(['M-M','F-M','F-F']),
 wire_length_cm:z.union([z.literal(10),z.literal(20),z.literal(30)]),
 stock:z.number().int().min(0).max(1000000).nullable(),
 version:z.number().int().min(1)
});
const schema=z.object({rows:z.array(rowSchema).length(9),reason:z.string().trim().min(1).max(300).default('Updated Dupont variant stock counts')});

export async function POST(req){
 let admin;
 try{sameOrigin(req);admin=await requireAdmin();}
 catch{return Response.json({error:'Your admin session may have expired. Sign in again.'},{status:403,headers:{'Cache-Control':'no-store'}});}
 let parsed;
 try{parsed=schema.safeParse(await req.json());}
 catch{return Response.json({error:'The variant inventory form could not be read.'},{status:400});}
 if(!parsed.success)return Response.json({error:'Enter all nine Dupont type and length stock counts.'},{status:400});
 const {rows,reason}=parsed.data;
 const keys=new Set(rows.map(row=>row.connector_type+'|'+row.wire_length_cm));
 if(keys.size!==9)return Response.json({error:'Each Dupont connector type and length must appear exactly once.'},{status:400});
 const client=await db().connect();let open=false;
 try{
  await client.query('BEGIN');open=true;
  const {rows:current}=await client.query(`SELECT * FROM product_variant_inventory
   WHERE product_id='cb-076' ORDER BY connector_type,wire_length_cm FOR UPDATE`);
  if(current.length!==9)throw Object.assign(new Error('Dupont variant inventory is not initialized. Refresh after the next catalog migration.'),{status:409});
  const saved=[];
  for(const input of rows){
   const before=current.find(row=>row.connector_type===input.connector_type&&row.wire_length_cm===input.wire_length_cm);
   if(!before||before.version!==input.version)throw Object.assign(new Error('A Dupont stock bin changed in another session. Refresh inventory and retry.'),{status:409});
   if(before.reserved_stock>0&&(input.stock===null||input.stock<before.reserved_stock)){
    throw Object.assign(new Error(input.connector_type+' · '+input.wire_length_cm+' cm has '+before.reserved_stock+' reserved unit(s); stock cannot be lower.'),{status:409});
   }
   const {rows:[after]}=await client.query(`UPDATE product_variant_inventory SET stock=$4,version=version+1,updated_at=now()
    WHERE product_id='cb-076' AND connector_type=$1 AND wire_length_cm=$2 AND version=$3 RETURNING *`,
    [input.connector_type,input.wire_length_cm,input.version,input.stock]);
   if(!after)throw Object.assign(new Error('A Dupont stock bin changed while saving. Refresh and retry.'),{status:409});
   await client.query(`INSERT INTO product_audit(product_id,actor,reason,before_data,after_data)
    VALUES('cb-076',$1,$2,$3,$4)`,[admin.email,reason+' · '+input.connector_type+' · '+input.wire_length_cm+' cm',JSON.stringify(before),JSON.stringify(after)]);
   saved.push(after);
  }
  await client.query('COMMIT');open=false;
  return Response.json({variantInventory:saved},{headers:{'Cache-Control':'no-store'}});
 }catch(error){
  if(open)await client.query('ROLLBACK').catch(()=>{});
  if(error.status===409)return Response.json({error:error.message},{status:409,headers:{'Cache-Control':'no-store'}});
  console.error('Dupont variant inventory save failed:',error.code||error.name);
  return Response.json({error:'Dupont variant inventory could not be saved. Please retry.'},{status:503,headers:{'Cache-Control':'no-store'}});
 }finally{client.release();}
}
