for (const bar of document.querySelectorAll('[data-compact-tabs]')) {
 const panel = bar.nextElementSibling;
 const buttons = [...bar.querySelectorAll('button')];
 buttons.forEach((button,i)=>button.addEventListener('click',()=>{
  panel.dataset.compactView = String(i);
  buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
 }));
}
