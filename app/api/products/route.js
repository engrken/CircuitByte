import previewCatalog from '../../../scripts/catalog.json';
import {db} from '../../../lib/db';
import {productOptions} from '../../../lib/product-options.mjs';
export const dynamic='force-dynamic';
export async function GET(){
 if(process.env.VERCEL_ENV==='preview'&&!process.env.CIRCUITBYTE_PREVIEW_DATABASE_URL){
  return Response.json(previewCatalog.map(({id,name,description,categories,price,quantityLabel})=>({
   id,name,description,categories,price,quantityLabel,stock:null,image:null,imageAvailable:false,options:productOptions[id]||null,
   ...(id==='cb-076'?{variantPrices:['M-M','F-M','F-F'].flatMap(connector_type=>[10,20,30].map(wire_length_cm=>({connector_type,wire_length_cm,price_cents:Math.round(price*100)})))}:{})
  })),{headers:{'Cache-Control':'no-store'}});
 }
 try{
  const {rows}=await db().query(`SELECT id,name,description,categories,price_cents,CASE WHEN stock IS NULL THEN NULL ELSE stock-reserved_stock END AS stock,quantity_label,image_url FROM products WHERE active=true ORDER BY name`);
  const [{rows:variants},{rows:prices}]=await Promise.all([
   db().query(`SELECT product_id,connector_type,wire_length_cm,stock,reserved_stock FROM product_variant_inventory WHERE product_id='cb-076' ORDER BY connector_type,wire_length_cm`),
   db().query(`SELECT product_id,connector_type,wire_length_cm,price_cents FROM product_variant_prices WHERE product_id='cb-076' ORDER BY connector_type,wire_length_cm`)
  ]);
  const variantPrices=prices.map(row=>({connector_type:row.connector_type,wire_length_cm:row.wire_length_cm,price_cents:Number(row.price_cents)}));
  const baseVariantPrice=variantPrices.length?Math.min(...variantPrices.map(row=>row.price_cents))/100:null;
  return Response.json(rows.map(p=>({
   id:p.id,name:p.name,description:p.description,categories:p.categories,price:p.id==='cb-076'&&baseVariantPrice!==null?baseVariantPrice:p.price_cents/100,
   stock:p.id==='cb-076'?null:p.stock,quantityLabel:p.quantity_label,image:p.image_url,imageAvailable:!!p.image_url,
   options:productOptions[p.id]||null,
   ...(p.id==='cb-076'?{variantInventory:variants.map(v=>({connector_type:v.connector_type,wire_length_cm:v.wire_length_cm,stock:v.stock===null?null:v.stock-v.reserved_stock})),variantPrices}:{})
  })),{headers:{'Cache-Control':'public, s-maxage=15, stale-while-revalidate=30'}});
 }catch{return Response.json({error:'Catalog temporarily unavailable'},{status:503,headers:{'Cache-Control':'no-store'}}); }
}
