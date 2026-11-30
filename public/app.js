'use strict';
const $=s=>document.querySelector(s),money=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(n);
const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x;};
let products=[],cart=[],category='all',detailId='',toastTimer,page=1,pageSize=12;
const isCatalog=Boolean($('#products'));
const catalogWideLayout=isCatalog?window.matchMedia?.('(min-width: 992px)'):null;
const categoryMenu=isCatalog?$('.category-menu'):null;
if(catalogWideLayout&&categoryMenu){
 const syncCategories=()=>{categoryMenu.open=catalogWideLayout.matches;};
 syncCategories();
 catalogWideLayout.addEventListener('change',syncCategories);
}
const shopMenuToggle=$('.shop-menu-toggle');
if(shopMenuToggle){
 const menuIsOpen=()=>shopMenuToggle.getAttribute('aria-expanded')==='true';
 const closeMenu=()=>shopMenuToggle.setAttribute('aria-expanded','false');
 window.matchMedia?.('(min-width: 1200px)').addEventListener('change',closeMenu);
 shopMenuToggle.addEventListener('click',()=>{
  shopMenuToggle.setAttribute('aria-expanded',String(!menuIsOpen()));
 });
 $('.header').addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!menuIsOpen())return;
  closeMenu();
  shopMenuToggle.focus();
 });
}
const cartParams=new URLSearchParams(location.search);
if(!isCatalog&&(new URLSearchParams(location.search).has('product')||new URLSearchParams(location.search).has('cart')))location.replace('/catalog'+location.search);
const labels={all:'All components',components:'Components',sensors:'Sensors',modules:'Modules',motors:'Motors',boards:'Boards',tools:'Tools & supplies'};
function toast(t){clearTimeout(toastTimer);$('#toast').textContent=t;$('#toast').classList.add('visible');toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),3200);}
function save(){try{localStorage.setItem('circuitbyte.cart.v2',JSON.stringify(cart));}catch{toast('Storage unavailable. Your cart lasts for this visit only.');}}
const validWireLength=value=>[10,20,30].includes(value);
const variantStock=(product,option,length)=>{
 if(!product?.options?.wireLengthsCm)return product?.stock??null;
 const row=product.variantInventory?.find(item=>item.connector_type===option&&item.wire_length_cm===length);
 return row?row.stock:null;
};
const variantPriceCents=(product,option,length)=>{if(!product?.options?.wireLengthsCm)return Math.round((product?.price||0)*100);const row=product.variantPrices?.find(item=>item.connector_type===option&&item.wire_length_cm===length);return row?Number(row.price_cents):null;};
const itemPriceCents=(product,item)=>product?.options?.wireLengthsCm?variantPriceCents(product,item.option,item.wireLengthCm):Math.round((product?.price||0)*100);
const variantQuantity=(id,option,length)=>cart.reduce((sum,item)=>sum+(item.id===id&&(item.option||'')===(option||'')&&item.wireLengthCm===length?item.quantity:0),0);
const sameVariant=(a,b)=>a.id===b.id&&(a.option||'')===(b.option||'')&&a.wireLengthCm===b.wireLengthCm;
function load(){
 try{
  const saved=JSON.parse(localStorage.getItem('circuitbyte.cart.v2')||localStorage.getItem('cart')||'[]');
  if(!Array.isArray(saved))return;
  for(const row of saved){
   const product=products.find(p=>p.id===row?.id||(!row?.id&&p.name===row?.name));
   if(!product||product.stock===0||!Number.isInteger(row.quantity)||row.quantity<1)continue;
   const savedOption=product.id==='cb-076'&&row.option==='M-F'?'F-M':row.option;
   const option=product.options?.options.includes(savedOption)?savedOption:'';
   const wireLengthCm=product.options?.wireLengthsCm&&validWireLength(row.wireLengthCm)?row.wireLengthCm:undefined;
   const item={id:product.id,option,wireLengthCm,quantity:Math.min(999,row.quantity)};
   const existing=cart.find(line=>sameVariant(line,item));
   if(existing)existing.quantity=Math.min(999,existing.quantity+item.quantity);
   else cart.push(item);
  }
 }catch{}
}
function add(id,option='',wireLengthCm){
 const product=products.find(p=>p.id===id);
 if(!product){toast('This item is no longer available.');return false;}
 if(product.options&&!product.options.options.includes(option)){toast('Choose '+product.options.label.toLowerCase()+' first.');return false;}
 if(product.options?.wireLengthsCm&&!validWireLength(wireLengthCm)){toast('Choose the Dupont wire length in centimeters.');return false;}
 if(product.options?.wireLengthsCm&&variantPriceCents(product,option,wireLengthCm)===null){toast('A price is not configured for this Dupont type and length yet. Please contact CircuitByte.');return false;}
 const available=product.options?.wireLengthsCm?variantStock(product,option,wireLengthCm):product.stock;
 const quantity=product.options?.wireLengthsCm?variantQuantity(id,option,wireLengthCm):cart.reduce((n,item)=>n+(item.id===id?item.quantity:0),0);
 if(available===null){toast('Stock has not been counted for this Dupont type and length yet. Please check back after inventory is updated.');return false;}
 if(available===0){toast('That Dupont connector type and length is out of stock.');return false;}
 if(quantity>=available){toast('The available stock for this exact choice is already in your cart.');return false;}
 const choice={id,option,wireLengthCm,quantity:1};
 const existing=cart.find(line=>sameVariant(line,choice));
 if(existing)existing.quantity=Math.min(999,existing.quantity+1);
 else cart.push(choice);
 save();renderCart();toast('Added to your cart');return true;
}
function total(){return cart.reduce((sum,item)=>sum+(itemPriceCents(products.find(p=>p.id===item.id),item)??0)*item.quantity,0)/100;}
function invalidate(){ $('#order-result').hidden=true;$('#order-message').value=''; }
function changeVariant(item,choice){
 Object.assign(item,choice);
 const duplicate=cart.find(line=>line!==item&&sameVariant(line,item));
 if(duplicate){
  duplicate.quantity=Math.min(999,duplicate.quantity+item.quantity);
  cart.splice(cart.indexOf(item),1);
 }
 save();renderCart();
}
function renderCart(){
 invalidate();$('#cart-lines').replaceChildren();$('#cart-count').textContent=cart.reduce((a,x)=>a+x.quantity,0);
 if(appliedPromo||quotingPromo)clearPromotion('Cart changed. Apply the promo code again.');
 $('#prepare').disabled=!cart.length;$('#subtotal').textContent=money(total());
 if(!cart.length)$('#cart-lines').append(el('p','muted','Your cart is waiting for your next idea. Add a component to get started.'));
 cart.forEach((item,index)=>{
  const product=products.find(p=>p.id===item.id),line=el('div','cart-line');
  line.append(el('h3','',product.name));
  if(product.options){
   const label=el('label','cart-option-label',product.options.label),select=el('select','cart-option');
   select.setAttribute('aria-label',product.options.label+' for '+product.name);
   select.append(new Option('Choose '+product.options.label.toLowerCase(),''));
   for(const value of product.options.options)select.append(new Option(value,value));
   select.value=item.option||'';
   select.onchange=()=>changeVariant(item,{option:select.value});
   label.append(select);line.append(label);
  }
  if(product.options?.wireLengthsCm){
   const label=el('label','cart-option-label','Wire length (cm)'),select=el('select','cart-option');
   select.setAttribute('aria-label','Wire length in centimeters for '+product.name);
   select.append(new Option('Choose a length',''));
   for(const value of product.options.wireLengthsCm)select.append(new Option(value+' cm',String(value)));
   select.value=item.wireLengthCm===undefined?'':String(item.wireLengthCm);
   select.onchange=()=>changeVariant(item,{wireLengthCm:validWireLength(Number(select.value))?Number(select.value):undefined});
   label.append(select);line.append(label);
  }
  const controls=el('div','cart-controls');
  controls.append(el('span','',money((itemPriceCents(product,item)??0)/100)));
  for(const [text,delta,label] of [['−',-1,'Decrease'],['+',1,'Increase']]){
   const button=el('button','',text);button.type='button';
   button.setAttribute('aria-label',`${label} ${product.name}`);
   const quantity=product.options?.wireLengthsCm?variantQuantity(item.id,item.option,item.wireLengthCm):cart.reduce((n,other)=>n+(other.id===item.id?other.quantity:0),0);
   const available=product.options?.wireLengthsCm?variantStock(product,item.option,item.wireLengthCm):product.stock;
   button.disabled=delta<0?item.quantity<=1:available===null||available===0||quantity>=available;
   button.onclick=()=>{item.quantity+=delta;save();renderCart();};
   if(delta===1)controls.append(el('span','',item.quantity));
   controls.append(button);
  }
  const remove=el('button','remove','Remove');
  remove.onclick=()=>{cart.splice(index,1);save();renderCart();};
  controls.append(remove);line.append(controls);$('#cart-lines').append(line);
 });
}
function renderCategories(){
 const host=$('#categories');
 if(!host)return;
 host.replaceChildren();
 for(const [id,name] of Object.entries(labels)){
  const button=el('button','category list-group-item list-group-item-action'+(category===id?' active':''));
  button.type='button';
  button.setAttribute('aria-pressed',String(category===id));
  const count=id==='all'?products.length:products.filter(product=>product.categories.includes(id)).length;
  button.append(el('span','',name),el('span','count',count));
  button.onclick=()=>{
   const wasFocused=document.activeElement===button;
   category=id;
   page=1;
   renderCategories();
   renderProducts();
   syncCatalogUrl();
   if(catalogWideLayout&&!catalogWideLayout.matches){
    categoryMenu.open=false;
    categoryMenu.querySelector('summary').focus({preventScroll:true});
   }else if(wasFocused){
    host.querySelector('.active').focus({preventScroll:true});
   }
  };
  host.append(button);
 }
}
function icon(){const wrap=el('div');wrap.innerHTML='<svg aria-hidden="true" viewBox="0 0 120 90" fill="none"><g stroke="currentColor" stroke-width="2"><rect x="35" y="20" width="50" height="50" rx="4"/><rect x="44" y="29" width="32" height="32" rx="2"/><path d="M44 10V20M55 10V20M66 10V20M77 10V20M44 70V80M55 70V80M66 70V80M77 70V80M25 29H35M25 40H35M25 51H35M25 62H35M85 29H95M85 40H95M85 51H95M85 62H95"/></g></svg>';return wrap.firstChild;}
function updateDetailAvailability(product){
 const select=$('#detail-option'),length=$('#detail-wire-length');
 if(product.options?.wireLengthsCm){
  const type=select.value,cm=Number(length.value),typePrice=type&&validWireLength(cm)?variantPriceCents(product,type,cm):null;
  $('#detail-price').textContent=type&&validWireLength(cm)?(typePrice===null?'Price unavailable':money(typePrice/100)):'Choose a type and length to see price';
  if(!type||!validWireLength(cm)){
   $('#detail-quantity').textContent='Choose a connector type and length to check availability.';
   $('#detail-add').disabled=false;return;
  }
  const row=product.variantInventory?.find(item=>item.connector_type===type&&item.wire_length_cm===cm);
  $('#detail-quantity').textContent=!row||row.stock===null
   ?'Stock not counted for '+type+' · '+cm+' cm. Please contact CircuitByte before ordering.'
   :row.stock===0?'Out of stock: '+type+' · '+cm+' cm':'Available: '+row.stock+' · '+type+' · '+cm+' cm';
  $('#detail-add').disabled=!row||row.stock===null||row.stock===0||typePrice===null;
  return;
 }
 $('#detail-price').textContent=money(product.price);
 $('#detail-quantity').textContent=[product.quantityLabel,product.stock===null?'Availability: please confirm':product.stock===0?'Out of stock':'Stock: '+product.stock].filter(Boolean).join(' · ');
 $('#detail-add').disabled=product.stock===0;
}
function details(product){
 detailId=product.id;
 $('#detail-learn').href='/learn/'+product.id;$('#detail-title').textContent=product.name;
 $('#detail-desc').textContent=product.description;
 $('#detail-price').textContent=product.options?.wireLengthsCm?'From '+money(product.price):money(product.price);
 const select=$('#detail-option'),length=$('#detail-wire-length');
 $('#detail-option-wrap').hidden=!product.options;
 select.required=Boolean(product.options);select.replaceChildren();
 if(product.options){
  $('#detail-option-label').textContent=product.options.label;
  select.append(new Option('Choose '+product.options.label.toLowerCase(),''));
  for(const value of product.options.options)select.append(new Option(value,value));
 }
 $('#detail-wire-length-wrap').hidden=!product.options?.wireLengthsCm;
 length.required=Boolean(product.options?.wireLengthsCm);length.replaceChildren(new Option('Choose a length',''));
 if(product.options?.wireLengthsCm)for(const value of product.options.wireLengthsCm)length.append(new Option(value+' cm',String(value)));
 length.value='';
 select.onchange=()=>updateDetailAvailability(product);
 length.onchange=()=>updateDetailAvailability(product);
 updateDetailAvailability(product);
 $('#details-dialog').showModal();
}
function renderProducts(){if(!isCatalog)return;const term=$('#search').value.trim().toLowerCase();let shown=products.filter(p=>(category==='all'||p.categories.includes(category))&&`${p.name} ${p.description}`.toLowerCase().includes(term));const sort=$('#sort').value;if(sort==='low')shown.sort((a,b)=>a.price-b.price);if(sort==='high')shown.sort((a,b)=>b.price-a.price);if(sort==='name')shown.sort((a,b)=>a.name.localeCompare(b.name));const pages=Math.max(1,Math.ceil(shown.length/pageSize));page=Math.min(Math.max(1,page),pages);const start=(page-1)*pageSize;$('#catalog-count').textContent=shown.length?`Showing ${start+1}–${Math.min(start+pageSize,shown.length)} of ${shown.length} products`:'0 matching products';renderPagination(pages,shown.length);$('#filter-title').textContent=labels[category];$('#empty').hidden=!!shown.length;$('#products').replaceChildren();shown.slice(start,start+pageSize).forEach(p=>{const column=el('div','col'),card=el('article','product card h-100 shadow-sm'),visual=el('div','product-visual');visual.append(icon(),el('small','','PHOTO PENDING'));if(p.imageAvailable){const img=el('img');img.src=p.image;img.alt=p.name;img.loading='lazy';img.onload=()=>visual.classList.add('has-photo');img.onerror=()=>{visual.classList.remove('has-photo');img.remove();};visual.append(img);}const body=el('div','product-body card-body');body.append(el('span','product-category badge text-bg-light',labels[p.categories[0]]));const title=el('h3'),open=el('button','product-title',p.name);open.onclick=()=>details(p);title.append(open);body.append(title,el('p','',p.description),el('p','',p.options?.wireLengthsCm?'Prices vary by connector type and length; stock is tracked by exact SKU':p.stock===null?'Availability: confirm with us':p.stock===0?'Out of stock':`In stock: ${p.stock}`));const bottom=el('div','product-bottom');bottom.append(el('span','price',(p.options?.wireLengthsCm?'From ':'')+money(p.price)));const b=el('button','add btn btn-primary',p.options?'Choose option ↗':'Add to cart +');b.setAttribute('aria-label',`${p.options?'Choose option for':'Add'} ${p.name}`);b.disabled=p.stock===0;b.onclick=()=>p.options?details(p):add(p.id);bottom.append(b);body.append(bottom);card.append(visual,body);column.append(card);$('#products').append(column);});}
$('#cart-open').onclick=openCart;$('#how').onclick=()=>$('#how-dialog').showModal();document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));$('#detail-add').onclick=()=>{
 const product=products.find(p=>p.id===detailId);
 if(!product)return;
 const select=$('#detail-option'),length=$('#detail-wire-length');
 const option=product.options?select.value:'';
 const wireLengthCm=product.options?.wireLengthsCm?Number(length.value):undefined;
 if(product.options&&!option){select.focus();toast('Choose '+product.options.label.toLowerCase()+' first.');return;}
 if(product.options?.wireLengthsCm&&!validWireLength(wireLengthCm)){length.focus();toast('Choose the Dupont wire length in centimeters.');return;}
 if(add(product.id,option,wireLengthCm))$('#details-dialog').close();
 else updateDetailAvailability(product);
};
if(isCatalog){$('#search').oninput=()=>{page=1;renderProducts();syncCatalogUrl(true);};$('#sort').onchange=()=>{page=1;renderProducts();syncCatalogUrl();};$('#page-size').onchange=()=>{pageSize=Number($('#page-size').value);page=1;renderProducts();syncCatalogUrl();};$('#reset').onclick=()=>{category='all';page=1;$('#search').value='';$('#sort').value='featured';renderCategories();renderProducts();syncCatalogUrl();};}$('#checkout').addEventListener('input',invalidate);
let checkoutUser=null;
async function openCart(){
 const dialog=$('#cart-dialog');
 if(!dialog.open)dialog.showModal();
 const status=$('#checkout-session');
 const signIn=$('#checkout-sign-in'),register=$('#checkout-register');
 signIn.textContent='Sign in';register.hidden=false;
 status.textContent='Checking your account…';
 try{
  const response=await fetch('/api/auth/get-session',{cache:'no-store'});
  if(!response.ok)throw Error();
  const session=await response.json();
  checkoutUser=session?.user?.emailVerified?session.user:null;
  $('#checkout-auth').hidden=Boolean(checkoutUser);
  $('#checkout').hidden=!checkoutUser;
  if(checkoutUser){
   $('#checkout-account').textContent='Ordering as '+checkoutUser.email;
   const name=$('#checkout input[name="name"]');
   if(!name.value)name.value=checkoutUser.name||'';
  }
  const pending=session?.user&&!session.user.emailVerified;
  signIn.textContent=pending?'Verify account':'Sign in';
  register.hidden=Boolean(pending);
  status.textContent=pending?'Your account is pending verification. Open My Dashboard to activate it.':'';
 }catch{
  checkoutUser=null;$('#checkout').hidden=true;$('#checkout-auth').hidden=false;
  status.textContent='Your session could not be checked. Sign in or reopen the cart.';
 }
}
$('#change-checkout-account').onclick=async()=>{
 try{
  const response=await fetch('/api/auth/sign-out',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if(!response.ok)throw Error();
  window.location.assign('/dashboard?checkout=1'+(paymentSelect.value==='qrph'?'&payment=qrph':''));
 }catch{toast('Could not sign out. Please try again.');}
};
const paymentSelect=$('#checkout select[name="paymentMethod"]');
if(cartParams.get('payment')==='qrph'){
 paymentSelect.value='qrph';
 for(const link of $('#checkout-auth').querySelectorAll('a')){
  const url=new URL(link.href);url.searchParams.set('payment','qrph');link.href=url;
 }
}
const fulfillmentSelect=$('#checkout select[name="fulfillmentMethod"]');
function showPaymentDetails(){
 const lbc=fulfillmentSelect.value==='lbc';
 const noItemPayment=(appliedPromo?.total_cents??total())===0;
 paymentSelect.options[0].disabled=lbc&&!noItemPayment;
 paymentSelect.options[0].textContent=noItemPayment?'No item payment due':lbc?'Cash at handover (local meetup only)':'Cash at handover';
 paymentSelect.options[1].disabled=noItemPayment;
 if(lbc&&!noItemPayment)paymentSelect.value='qrph';
 else if(noItemPayment)paymentSelect.value='cash';
 $('#qr-checkout-note').hidden=paymentSelect.value!=='qrph';
}
paymentSelect.onchange=showPaymentDetails;
const checkoutLocation=$('#checkout input[name="location"]');
const deliveryFeeAccepted=$('#checkout input[name="deliveryFeeAccepted"]');
const promoInput=$('#shop-coupon'),promoStatus=$('#promo-status'),applyPromoButton=$('#apply-promo');
let appliedPromo=null,quotingPromo=false,promoRevision=0;
function showFulfillmentDetails(){
 const method=fulfillmentSelect.value;
 const maxim=method==='maxim',lbc=method==='lbc';
 const free=Boolean(appliedPromo?.promotion.free_maxim);
 const feeRequired=lbc||(maxim&&!free);
 $('#courier-checkout-note').hidden=!feeRequired;
 $('#lbc-checkout-note').hidden=!lbc;
 $('#meetup-checkout-note').hidden=maxim||lbc;
 deliveryFeeAccepted.required=feeRequired;
 deliveryFeeAccepted.disabled=!feeRequired;
 deliveryFeeAccepted.closest('label').hidden=!feeRequired;
 $('#courier-fee-message').textContent=lbc
  ?'The LBC shipping fee is not included in the item total. CircuitByte will confirm the current quote; the buyer pays it separately.'
  :free?'CircuitByte covers the Maxim courier fee with this promo.':'You pay the Maxim courier fee separately. CircuitByte confirms delivery arrangements before booking.';
 $('#courier-fee-ack-text').textContent=lbc?'I understand that I will pay the separately quoted LBC shipping fee.':'I will pay the Maxim courier fee separately.';
 $('#checkout-location-label').textContent=lbc?'LBC delivery address in the Philippines':maxim?'Delivery address in Roxas City':'Preferred meetup point / landmark';
 checkoutLocation.placeholder=lbc?'House/building, street, barangay, city, province and postal code':maxim?'House number, street, barangay and landmark':'Barangay, street or landmark in Roxas City';
 checkoutLocation.autocomplete=maxim||lbc?'street-address':'off';
 checkoutLocation.minLength=lbc?15:5;
 showPaymentDetails();
}
fulfillmentSelect.onchange=()=>{if(appliedPromo||quotingPromo)clearPromotion('Delivery method changed. Apply the promo code again.');else showFulfillmentDetails();};
showFulfillmentDetails();

function cartOrderItems(){
 return cart.map(i=>({id:i.id,quantity:i.quantity,price_cents:itemPriceCents(products.find(p=>p.id===i.id),i),
  ...(i.option?{option:i.option}:{}),...(i.wireLengthCm!==undefined?{wireLengthCm:i.wireLengthCm}:{})}));
}
function showPromotion(message){
 promoStatus.textContent=message;
 $('#remove-promo').hidden=!appliedPromo;
 $('#promo-total').hidden=!appliedPromo;
 if(appliedPromo)$('#promo-total strong').textContent=money(appliedPromo.total_cents/100);
 const freeItems=appliedPromo?.total_cents===0;
 paymentSelect.options[0].textContent=freeItems?'No item payment due':'Cash at handover';
 paymentSelect.options[1].disabled=freeItems;
 if(freeItems)paymentSelect.value='cash';
 showPaymentDetails();showFulfillmentDetails();
}
function clearPromotion(message=''){
 promoRevision++;appliedPromo=null;quotingPromo=false;applyPromoButton.disabled=false;
 showPromotion(message);
}
async function applyPromotion(){
 const couponCode=promoInput.value.trim();
 if(!couponCode){clearPromotion('Enter a promo code.');return;}
 if(!cart.length){clearPromotion('Add an item to the cart before applying a code.');return;}
 clearPromotion('Checking promo code…');
 const revision=promoRevision;
 quotingPromo=true;applyPromoButton.disabled=true;
 try{
  const response=await fetch('/api/orders/promotion',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({couponCode,items:cartOrderItems(),fulfillmentMethod:fulfillmentSelect.value})});
  const result=await response.json();
  if(revision!==promoRevision)return;
  if(!response.ok)throw Error(result.error||'Unable to apply this promo code.');
  appliedPromo=result;
  const promo=result.promotion;
  promoInput.value=promo.code;
  const benefit=promo.gift?`${promo.gift.quantity} × ${promo.gift.name}${promo.gift.option?' ('+promo.gift.option+')':''} free`:
   promo.free_maxim?'Maxim delivery fee covered':`${money(promo.discount_cents/100)} off`;
  showPromotion(`${promo.code} applied. ${benefit}.`);
 }catch(error){if(revision===promoRevision)clearPromotion(error.message);}
 finally{if(revision===promoRevision){quotingPromo=false;applyPromoButton.disabled=false;}}
}
applyPromoButton.onclick=applyPromotion;
promoInput.oninput=()=>clearPromotion();
promoInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();applyPromotion();}};
$('#remove-promo').onclick=()=>{promoInput.value='';clearPromotion('Promo code removed.');};

const attemptKey='circuitbyte.checkoutAttempt';
let checkoutAttempt=null,placing=false;
async function checkoutFingerprint(payload){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
 return Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
}
function saveCheckoutAttempt(){
 try{sessionStorage.setItem(attemptKey,JSON.stringify(checkoutAttempt));}catch{}
}
const restoredAttempt=(async()=>{
 try{
  const attempt=JSON.parse(sessionStorage.getItem(attemptKey)||'null');
  if(!attempt)return;
  // Upgrade pending checkouts that stored the form as plain text.
  if(!/^[0-9a-f]{64}$/.test(attempt.fingerprint)){
   sessionStorage.removeItem(attemptKey);
   attempt.fingerprint=await checkoutFingerprint(attempt.fingerprint);
  }
  checkoutAttempt={fingerprint:attempt.fingerprint,requestId:attempt.requestId,token:attempt.token};
  saveCheckoutAttempt();
 }catch{}
})();
$('#checkout').onsubmit=async e=>{
 e.preventDefault();if(!cart.length||placing)return;
 const f=new FormData(e.currentTarget);
 if(cart.some(i=>products.find(p=>p.id===i.id)?.options&&!i.option)){toast('Choose an option for each product in your cart.');return;}
 if(cart.some(i=>products.find(p=>p.id===i.id)?.options?.wireLengthsCm&&!validWireLength(i.wireLengthCm))){toast('Choose a length for each Dupont wire in your cart.');return;}
 if(!checkoutUser?.emailVerified){toast('Verify your email before placing an order.');return;}
 if(promoInput.value.trim()&&!appliedPromo){promoStatus.textContent=quotingPromo?'Wait for the promotion to finish checking.':'Apply the promo code or clear it before placing your order.';promoInput.focus();return;}
 const fulfillmentMethod=String(f.get('fulfillmentMethod')||'meetup');
 const maxim=fulfillmentMethod==='maxim',lbc=fulfillmentMethod==='lbc';
 const freeDelivery=appliedPromo?.promotion.free_maxim;
 if((lbc||(maxim&&!freeDelivery))&&f.get('deliveryFeeAccepted')!=='yes'){toast(lbc?'Please acknowledge that the separately quoted LBC shipping fee is paid by the buyer.':'Please acknowledge the separate Maxim delivery fee.');return;}
 if(lbc&&String(f.get('location')||'').trim().length<15){toast('Enter the full LBC delivery address, including the city, province, and postal code.');return;}
 if(lbc&&f.get('paymentMethod')!=='qrph'&&(appliedPromo?.total_cents??total())>0){toast('LBC orders require QR Ph payment for the item total before dispatch.');return;}
 const payload={
  name:String(f.get('name')),contact:String(f.get('contact')),location:String(f.get('location')),
  ...(lbc?{}:{city:'Roxas City, Capiz'}),paymentMethod:String(f.get('paymentMethod')),notes:String(f.get('notes')||''),
  invoice:{name:String(f.get('invoiceName')||''),address:String(f.get('invoiceAddress')||''),tin:String(f.get('invoiceTin')||'')},
  items:cartOrderItems(),
  ...(fulfillmentMethod!=='meetup'?{fulfillmentMethod,deliveryFeeAccepted:f.get('deliveryFeeAccepted')==='yes'}:{}),
  ...(appliedPromo?{couponCode:appliedPromo.promotion.code,couponId:appliedPromo.promotion.id,
   couponVersion:appliedPromo.promotion.version,couponTotalCents:appliedPromo.total_cents}:{})
 };
 placing=true;$('#prepare').disabled=true;$('#prepare').textContent='Submitting…';
 try{
  await restoredAttempt;
  const fingerprint=await checkoutFingerprint(JSON.stringify({...payload,account:checkoutUser.id}));
  if(checkoutAttempt&&checkoutAttempt.fingerprint!==fingerprint){
   toast('A previous submission needs checking. Use Track order before changing this checkout.');
   window.location.href='/track.html#'+checkoutAttempt.token;return;
  }
  if(!checkoutAttempt){
   checkoutAttempt={fingerprint,requestId:crypto.randomUUID(),token:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};
   saveCheckoutAttempt();
  }
  const response=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({...payload,requestId:checkoutAttempt.requestId,token:checkoutAttempt.token})});
  const data=await response.json();
  if(!response.ok){
   if(response.status<500){checkoutAttempt=null;try{sessionStorage.removeItem(attemptKey);}catch{}if(appliedPromo)clearPromotion(data.error||'Apply the promo code again.');}
   throw Error(data.error||'Unable to submit order');
  }
  const link=location.origin+'/track.html#'+checkoutAttempt.token;
  try{localStorage.setItem('circuitbyte.lastTracking',checkoutAttempt.token);sessionStorage.removeItem(attemptKey);}catch{}
  checkoutAttempt=null;cart=[];promoInput.value='';clearPromotion();save();renderCart();
  const purchasedIds=payload.items.map(item=>item.id).filter(id=>/^cb-\d{3}$/.test(id)).slice(0,16);
  $('#studio-build-order').href='/studio?parts='+encodeURIComponent(purchasedIds.join(','));
  const handover=data.fulfillment_method==='maxim'?(data.promotion?.free_maxim?'Maxim door-to-door. CircuitByte covers the courier fee.':'Maxim door-to-door. You pay the courier fee separately.'):data.fulfillment_method==='lbc'?'LBC shipping to your address. The actual LBC fee is quoted separately and paid by the buyer.':'Meetup in Roxas City, Capiz.';
  const payment=data.total_cents===0?'No item payment due.':data.payment_method==='qrph'?'QR Ph: View the QR in My Orders when CircuitByte opens payment.':'Cash at handover. CircuitByte will confirm the arrangements.';
  const promo=data.promotion?`\nPromo code: ${data.promotion.code}${data.promotion.discount_cents?' (−'+money(data.promotion.discount_cents/100)+')':''}${data.promotion.gift?'\nFree gift: '+data.promotion.gift.quantity+' × '+data.promotion.gift.name:''}`:'';
  $('#order-message').value=`Order ${data.reference} — ${data.status}\nItems total: ${money(data.total_cents/100)}${promo}\n${handover}\n${payment}\n\nPrivate tracking link (keep safe):\n${link}`;
  let a=$('#track-new-order');if(!a){a=el('a','primary','Track this order →');a.id='track-new-order';$('#order-result').prepend(a);}
  a.href=link;$('#order-result').hidden=false;$('#order-result').scrollIntoView({block:'nearest'});
  checkoutLocation.value='';$('#checkout textarea[name="notes"]').value='';
  for(const field of ['invoiceName','invoiceAddress','invoiceTin'])$('#checkout input[name="'+field+'"]').value='';
  toast('Order recorded. Check your email for confirmation.');
 }catch(err){toast(err.message+' — Retry unchanged if the connection failed.');}
 finally{placing=false;$('#prepare').disabled=!cart.length;$('#prepare').textContent='Place order ↗';}
};
$('#copy-order').onclick=async()=>{try{await navigator.clipboard.writeText($('#order-message').value);toast('Order confirmation copied. Keep your tracking link safe.');}catch{$('#order-message').focus();$('#order-message').select();toast('Select and copy the message manually.');}};$('#year').textContent=new Date().getFullYear();
fetch('/api/products').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{products=data;
 const suggested=products.find(p=>p.options?.wireLengthsCm)?.options.wireLengthsCm||[];
 $('#wire-length-suggestions').replaceChildren(...suggested.map(length=>new Option(length+' cm',String(length))));
 load();readCatalogUrl();renderCategories();renderProducts();renderCart();const requested=new URLSearchParams(location.search).get('product');const selected=products.find(p=>p.id===requested);if(selected)details(selected);else if(new URLSearchParams(location.search).get('cart')==='1')openCart();}).catch(()=>{if(isCatalog){$('#catalog-count').textContent='Catalog could not load. Please refresh the page.';$('#products').append(el('p','muted','We could not reach the catalog. Please try again shortly or contact CircuitByte.'));}else toast('Products could not load. Please refresh before opening your cart.');$('#prepare').disabled=true;});

function readCatalogUrl(){if(!isCatalog)return;const q=new URLSearchParams(location.search);category=Object.hasOwn(labels,q.get('category'))?q.get('category'):'all';page=Math.max(1,parseInt(q.get('page'),10)||1);pageSize=[12,24,48].includes(Number(q.get('size')))?Number(q.get('size')):12;$('#page-size').value=pageSize;$('#search').value=(q.get('q')||'').slice(0,200);$('#sort').value=['featured','low','high','name'].includes(q.get('sort'))?q.get('sort'):'featured';}
function syncCatalogUrl(replace=false){if(!isCatalog)return;const url=new URL(location.href);for(const [key,value] of Object.entries({page:page>1?page:'',size:pageSize!==12?pageSize:'',category:category==='all'?'':category,q:$('#search').value.trim(),sort:$('#sort').value==='featured'?'':$('#sort').value})){if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);}history[replace?'replaceState':'pushState']({},'',url);}
function renderPagination(pages,count){const host=$('#pagination');host.replaceChildren();$('#page-status').textContent=count?`Page ${page} of ${pages}`:'No results. Try changing your filters.';if(!count)return;
 const item=(label,target,disabled=false,current=false)=>{const li=el('li','page-item'+(current?' active':'')),b=el('button','page-link',String(label));b.type='button';b.disabled=disabled;b.setAttribute('aria-label',typeof label==='number'?'Page '+label:label+' page');if(current)b.setAttribute('aria-current','page');b.onclick=()=>{page=target;renderProducts();syncCatalogUrl();$('#filter-title').tabIndex=-1;$('#filter-title').focus({preventScroll:true});$('#catalog').scrollIntoView({block:'start',behavior:'auto'});};li.append(b);host.append(li);};
 item('Previous',page-1,page===1);const visible=[...new Set([1,...Array.from({length:5},(_,i)=>page-2+i).filter(n=>n>=1&&n<=pages),pages])].sort((a,b)=>a-b);let previous=0;for(const n of visible){if(previous&&n-previous>1){const li=el('li','page-item disabled');li.append(el('span','page-link','…'));host.append(li);}item(n,n,false,n===page);previous=n;}item('Next',page+1,page===pages);
}
addEventListener('popstate',()=>{if(isCatalog){readCatalogUrl();renderCategories();renderProducts();}});
