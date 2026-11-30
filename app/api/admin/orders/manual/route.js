import {after} from 'next/server';
import {requireAdmin,sameOrigin} from '../../../../../lib/auth.js';
import {createManualOrder,errorResponse,readBody} from '../../../../../lib/orders.js';
import {deliverOrderInvoice} from '../../../../../lib/order-invoices.js';

export const dynamic='force-dynamic';
export async function POST(req){
 let admin;
 try{sameOrigin(req);admin=await requireAdmin();}
 catch{return Response.json({error:'Administrator sign-in required.'},{status:403,headers:{'Cache-Control':'private, no-store'}});}
 try{
  const body=await readBody(req);
  const order=await createManualOrder(body,admin.email);
  if(order.status==='Completed'&&typeof body.email==='string'&&body.email.trim()){
   const origin=process.env.BETTER_AUTH_URL||new URL(req.url).origin;
   after(()=>deliverOrderInvoice(order.id,origin).catch(error=>{
    console.error('Manual order invoice delivery failed:',error.code||error.name);
   }));
  }
  return Response.json({order},{status:201,headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return errorResponse(error);}
}
