import { safeImageUrl } from './security.js';
export function createIconPicker(select) {
  const root = document.createElement('div'); root.className = 'community-icon-picker';
  const preview = document.createElement('img'); preview.alt = 'アイコンのプレビュー'; preview.hidden = true;
  const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.setAttribute('aria-label','アイコン画像');
  const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'cm-btn cm-btn-ghost cm-btn-sm'; clear.textContent = '絵文字に戻す';
  const status = document.createElement('p'); status.setAttribute('role','status');
  root.append(preview,input,clear,status); select.after(root);
  let file = null, url = null, objectUrl = null, invalid = false;
  function paint() { if(objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = file ? URL.createObjectURL(file) : null; const src = objectUrl || safeImageUrl(url); preview.hidden = !src; if(src) preview.src = src; else preview.removeAttribute('src'); }
  function set(value) { file = null; url = value || null; invalid = false; input.value = ''; status.textContent = ''; paint(); }
  input.addEventListener('change', () => { const f = input.files[0]; if(!f) return; if(!['image/jpeg','image/png','image/webp'].includes(f.type) || f.size > 2097152 || !f.size) { invalid = true; status.textContent = 'JPEG・PNG・WebP（2MB以下）を選択してください。'; input.value = ''; return; } invalid = false; file = f; status.textContent = ''; paint(); });
  clear.addEventListener('click',()=>set(null));
  return {set, async resolve(upload) { if(invalid) throw new Error('画像を確認してください。'); return file ? await upload(file) : url; }};
}
