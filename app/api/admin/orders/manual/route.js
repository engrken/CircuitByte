import {requireAdmin,sameOrigin} from '../../../../../lib/auth.js';
import {createManualOrder,errorResponse,readBody} from '../../../../../lib/orders.js';

export const dynamic='force-dynamic';
export async function POST(req){
 let admin;
 try{sameOrigin(req);admin=await requireAdmin();}
 catch{return Response.json({error:'Administrator sign-in required.'},{status:403,headers:{'Cache-Control':'private, no-store'}});}
 try{
  const body=await readBody(req);
  const order=await createManualOrder(body,admin.email);
  return Response.json({order},{status:201,headers:{'Cache-Control':'private, no-store'}});
 }catch(error){return errorResponse(error);}
}
